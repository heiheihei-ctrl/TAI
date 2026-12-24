import { BadRequestException } from '@nestjs/common';
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { Agent, fetch as undiciFetch } from 'undici';

const nonPublicImageAddresses = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24],
  ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
] as const) nonPublicImageAddresses.addSubnet(address, prefix, 'ipv4');
const publicImageIpv6 = new BlockList();
publicImageIpv6.addSubnet('2000::', 3, 'ipv6');
nonPublicImageAddresses.addSubnet('2001::', 23, 'ipv6');
nonPublicImageAddresses.addSubnet('2001:db8::', 32, 'ipv6');
nonPublicImageAddresses.addSubnet('2002::', 16, 'ipv6');

function isPublicImageAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !nonPublicImageAddresses.check(address, 'ipv4');
  return family === 6 && publicImageIpv6.check(address, 'ipv6') &&
    !nonPublicImageAddresses.check(address, 'ipv6');
}

export async function downloadGptImage2Input(
  url: string,
  label: string,
  budget: { remaining: number },
): Promise<{ blob: Blob; extension: string }> {
  const inline = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/]+=*)$/i.exec(url);
  if (inline) {
    const buffer = Buffer.from(inline[2], 'base64');
    if (!buffer.length || buffer.length > Math.min(10 * 1024 * 1024, budget.remaining)) {
      throw new BadRequestException(`${label}大小不符合限制`);
    }
    budget.remaining -= buffer.length;
    return { blob: new Blob([buffer], { type: inline[1] }), extension: inline[1].slice(6) };
  }
  if (!/^https?:\/\//i.test(url)) throw new BadRequestException(`${label}仅支持公网图片地址`);
  const hostname = new URL(url).hostname.replace(/^\[|\]$/g, '');
  const addresses = await lookup(hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(({ address }) => !isPublicImageAddress(address))) {
    throw new BadRequestException(`${label}仅支持公网图片地址`);
  }
  // 固定本次校验过的 DNS 结果，避免下载时再次解析造成 DNS rebinding。
  const dispatcher = new Agent({ connect: {
    timeout: 30_000,
    lookup: (_hostname, options, callback) => {
      const address = addresses[0];
      if (options.all) callback(null, addresses);
      else callback(null, address.address, address.family);
    },
  } });
  try {
    // 不携带网关凭证；超时覆盖下载响应体，禁止重定向到未校验的地址。
    const response = await undiciFetch(url, {
      dispatcher,
      signal: AbortSignal.timeout(30_000),
      redirect: 'error',
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new BadRequestException(`${label}下载失败: HTTP ${response.status}`);
    }
    const mimeType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    const extensions: Record<string, string> = {
      'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif',
    };
    const extension = mimeType && extensions[mimeType];
    if (!extension) {
      await response.body?.cancel();
      throw new BadRequestException(`${label}未返回支持的图片文件（PNG/JPEG/WebP/GIF）`);
    }
    const maxBytes = 10 * 1024 * 1024;
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    const assertDownloadSize = (size: number) => {
      if (size > maxBytes) throw new BadRequestException(`${label}图片超过 10MB 限制`);
      if (size > budget.remaining) throw new BadRequestException('参考图和蒙版合计超过 50MB 限制');
    };
    try {
      assertDownloadSize(Number(response.headers.get('content-length')) || 0);
      if (response.body) {
        for await (const chunk of response.body) {
          bytes += chunk.byteLength;
          assertDownloadSize(bytes);
          chunks.push(chunk);
        }
      }
    } catch (error) {
      if (!response.body?.locked) await response.body?.cancel().catch(() => {});
      throw error;
    }
    if (!bytes) {
      throw new BadRequestException(`${label}图片文件为空`);
    }
    budget.remaining -= bytes;
    return { blob: new Blob([Buffer.concat(chunks)], { type: mimeType }), extension };
  } finally {
    await dispatcher.close();
  }
}
