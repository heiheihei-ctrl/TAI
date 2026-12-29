import React from "react";
import { Handle, Position, useStore } from "reactflow";
import { Send as SendIcon } from "lucide-react";
import ImagePreviewModal, { type ImageItem } from "../../ui/ImagePreviewModal";
import SmartImage from "../../ui/SmartImage";
import { useImageHistoryStore } from "../../../stores/imageHistoryStore";
import GenerationProgressBar from "./GenerationProgressBar";
import { useProjectContentStore } from "@/stores/projectContentStore";
import { parseFlowImageAssetRef } from "@/services/flowImageAssetStore";
import { useFlowImageAssetUrl } from "@/hooks/useFlowImageAssetUrl";
import { toRenderableImageSrc } from "@/utils/imageSource";
import { useLocaleText } from "@/utils/localeText";
import { isLinglongRestrictedPalette } from "@/config/linglongPalette";
import {
  flowImagePreviewWell,
  flowLetterboxBackground,
  useFlowNodeDarkTheme,
} from "./flowNodeDarkTheme";
import RunCreditBadge from "./RunCreditBadge";
import { useAIChatStore } from "@/stores/aiChatStore";
import { useImageNodeCreditsPreview } from "../hooks/useImageNodeCreditsPreview";
import FlowResizableNodeShell from "./FlowResizableNodeShell";

type NodeConfigMetadata = {
  type?: string;
  flowNodeType?: string;
  provider?: string;
  model?: string;
  aspectRatios?: string[];
  resolutions?: string[];
  showResolutionSelector?: boolean;
  showGoogleSearch?: boolean;
  showGoogleImageSearch?: boolean;
  maxReferenceImages?: number;
  defaultData?: Record<string, any>;
};

type NodeData = {
  status?: "idle" | "running" | "succeeded" | "failed";
  imageData?: string;
  imageUrl?: string;
  thumbnail?: string;
  error?: string;
  aspectRatio?: string;
  resolution?: string;
  quality?: "auto" | "low" | "medium" | "high" | "xhigh" | "max";
  presetPrompt?: string;
  googleSearch?: boolean;
  googleImageSearch?: boolean;
  model?: string;
  modelProvider?: string;
  linglongImageModel?: "glm-5.3" | "kimi-3.1" | "gpt-image-2.6-flare" | "gpt-image-2.6-sunburst";
  maxReferenceImages?: number;
  nodeConfigKey?: string;
  nodeConfigNameZh?: string;
  nodeConfigNameEn?: string;
  nodeConfigMetadata?: Record<string, any>;
  creditsPerCall?: number;
  managedModelKey?: string;
  vendorKey?: string;
  platformKey?: string;
  onRun?: (id: string) => void;
  onSend?: (id: string) => void;
  boxW?: number;
  boxH?: number;
};

type CreditNodeType =
  | "generate"
  | "generatePro"
  | "generateRef"
  | "analysis"
  | "seedream5"
  | "nano2"
  | "gptImage2"
  | "midjourney"
  | "midjourneyV7"
  | "niji7";

type Props = {
  id: string;
  data: NodeData;
  selected?: boolean;
};

const DEFAULT_ASPECT_RATIOS = [
  "1:1",
  "3:2",
  "2:3",
  "4:3",
  "3:4",
  "16:9",
  "9:16",
  "5:4",
  "4:5",
  "21:9",
  "2:1",
  "1:2",
  "9:21",
  "4:1",
  "1:4",
  "8:1",
  "1:8",
];
const DEFAULT_RESOLUTIONS = ["0.5K", "1K", "2K", "4K"];
const GPT_IMAGE_2_4K_SUPPORTED_ASPECT_RATIOS = [
  "16:9",
  "9:16",
  "2:1",
  "1:2",
  "21:9",
  "9:21",
] as const;
const GPT_IMAGE_2_4K_ASPECT_RATIO_SET = new Set<string>(
  GPT_IMAGE_2_4K_SUPPORTED_ASPECT_RATIOS
);
const GPT_IMAGE_2_STABLE_QUALITY_OPTIONS = [
  {
    value: "auto" as const,
    title: "auto",
    descZh: "自动（默认，通常等同 low）",
    descEn: "Automatic (default, usually similar to low)",
  },
  {
    value: "low" as const,
    title: "low",
  },
  {
    value: "medium" as const,
    title: "medium",
  },
  {
    value: "high" as const,
    title: "high",
  },
];

/** 普通路线（ToAPIs gpt-image-2-official）仅支持 low/medium/high */
const GPT_IMAGE_2_NORMAL_QUALITY_OPTIONS = [
  {
    value: "low" as const,
    title: "low",
  },
  {
    value: "medium" as const,
    title: "medium",
  },
  {
    value: "high" as const,
    title: "high",
  },
];

const GPT_IMAGE_25_QUALITY_OPTIONS = [
  { value: "low" as const, title: "Low" },
  { value: "medium" as const, title: "Medium" },
  { value: "high" as const, title: "High" },
  { value: "xhigh" as const, title: "Xhigh" },
  { value: "max" as const, title: "Max" },
];

const buildImageSrc = (value?: string): string | undefined => {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return toRenderableImageSrc(trimmed) || undefined;
};

const toStringList = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => (typeof item === "string" ? item.trim() : ""))
    .filter((item) => item.length > 0);
};

const resolveBool = (primary: unknown, fallback: boolean): boolean => {
  if (typeof primary === "boolean") return primary;
  return fallback;
};

const normalizeCreditNodeType = (value: string): CreditNodeType => {
  switch (value) {
    case "generate":
    case "generatePro":
    case "generateRef":
    case "analysis":
    case "seedream5":
    case "nano2":
    case "gptImage2":
    case "midjourney":
    case "midjourneyV7":
    case "niji7":
      return value;
    default:
      return "nano2";
  }
};

const inferNanoImageNodeType = (
  metadata: NodeConfigMetadata | undefined,
  data: NodeData,
  defaultData: Record<string, any> | undefined
): CreditNodeType => {
  const explicitType = normalizeCreditNodeType(
    metadata?.flowNodeType || metadata?.type || data.nodeConfigKey || ""
  );
  if (explicitType === "gptImage2") return "gptImage2";

  const candidateValues = [
    data.nodeConfigKey,
    data.nodeConfigNameZh,
    data.nodeConfigNameEn,
    data.managedModelKey,
    data.model,
    metadata?.model,
    metadata?.flowNodeType,
    metadata?.type,
    metadata?.provider,
    defaultData?.model,
    defaultData?.modelProvider,
  ];

  const normalized = candidateValues
    .filter((value): value is string => typeof value === "string")
    .map((value) => value.trim().toLowerCase());

  const isGptImage2 = normalized.some((value) =>
    value === "gptimage2" ||
    value === "gpt2" ||
    value === "gpt-image-2" ||
    value === "gpt image 2" ||
    value === "gpt 2" ||
    value.includes("gpt2") ||
    value.includes("gptimage2") ||
    value.includes("gpt-image-2")
  );
  return isGptImage2 ? "gptImage2" : explicitType;
};

function Nano2NodeInner({ id, data, selected }: Props) {
  const { lt } = useLocaleText();
  const { status, error } = data;
  const globalBananaImageRoute = useAIChatStore((state) => state.bananaImageRoute);
  const isGptImage25Node = data.nodeConfigKey === "gptImage25" ||
    (/^gpt-image-2\.5-(sunburst|flare)-(vip|official)$/.test(String(data.model || "")));
  const bananaImageRoute = isGptImage25Node ? "normal" : globalBananaImageRoute;

  const metadata = React.useMemo<NodeConfigMetadata | undefined>(() => {
    if (!data.nodeConfigMetadata || typeof data.nodeConfigMetadata !== "object") return undefined;
    return data.nodeConfigMetadata as NodeConfigMetadata;
  }, [data.nodeConfigMetadata]);
  const defaultData = React.useMemo<Record<string, any> | undefined>(() => {
    if (!metadata?.defaultData || typeof metadata.defaultData !== "object") return undefined;
    return metadata.defaultData as Record<string, any>;
  }, [metadata]);

  const resolvedNodeType = inferNanoImageNodeType(metadata, data, defaultData);
  const titleEn =
    data.linglongImageModel === "glm-5.3" || data.linglongImageModel === "kimi-3.1" ? lt("图像生成", "Image generation") :
    data.linglongImageModel === "gpt-image-2.6-flare" ? "GPT Image 2.6 Flare" :
    data.linglongImageModel === "gpt-image-2.6-sunburst" ? "GPT Image 2.6 Sunburst" :
    data.nodeConfigNameEn ||
    (isGptImage25Node ? "GPT-Image-2.5" : resolvedNodeType === "gptImage2" ? "GPT-Image-2" : "Nano2");
  const resolvedProvider =
    data.modelProvider ||
    metadata?.provider ||
    (typeof defaultData?.modelProvider === "string" ? defaultData.modelProvider : undefined) ||
    "nano2";

  const aspectRatioOptions = React.useMemo(() => {
    const fromMeta = toStringList(metadata?.aspectRatios);
    return fromMeta.length > 0 ? fromMeta : DEFAULT_ASPECT_RATIOS;
  }, [metadata?.aspectRatios]);
  const resolutionOptions = React.useMemo(() => {
    if (resolvedNodeType === "gptImage2") {
      return ["1K", "2K", "4K"];
    }
    const fromMeta = toStringList(metadata?.resolutions);
    return fromMeta.length > 0 ? fromMeta : DEFAULT_RESOLUTIONS;
  }, [metadata?.resolutions, resolvedNodeType]);

  const showResolutionSelector =
    resolvedNodeType === "gptImage2"
      ? true
      : resolveBool(metadata?.showResolutionSelector, true);
  const showGoogleSearch = resolveBool(metadata?.showGoogleSearch, true);
  const showGoogleImageSearch = resolveBool(metadata?.showGoogleImageSearch, true);
  const maxReferenceImages = React.useMemo(() => {
    const raw = Number(
      data.maxReferenceImages ??
        metadata?.maxReferenceImages ??
        defaultData?.maxReferenceImages
    );
    return Number.isFinite(raw) && raw > 0 ? Math.max(1, Math.floor(raw)) : undefined;
  }, [data.maxReferenceImages, metadata?.maxReferenceImages, defaultData?.maxReferenceImages]);

  const aspectRatioValue =
    data.aspectRatio ??
    (typeof defaultData?.aspectRatio === "string" ? defaultData.aspectRatio : "") ??
    "";
  const resolutionValue =
    data.resolution ||
    (typeof defaultData?.resolution === "string" ? defaultData.resolution : "") ||
    resolutionOptions[0] ||
    "1K";
  const isGptImage2Node = resolvedNodeType === "gptImage2";
  const isLinglongGptImage = isGptImage2Node && isLinglongRestrictedPalette();
  const pendingImage = isLinglongGptImage && (data.linglongImageModel === "glm-5.3" || data.linglongImageModel === "kimi-3.1");
  const showGptImage2QualitySelector = isGptImage2Node && !isLinglongGptImage;
  const gptImage2QualityOptions =
    isGptImage25Node ? GPT_IMAGE_25_QUALITY_OPTIONS : bananaImageRoute === "stable"
      ? GPT_IMAGE_2_STABLE_QUALITY_OPTIONS
      : GPT_IMAGE_2_NORMAL_QUALITY_OPTIONS;
  const normalizedResolutionValue =
    typeof resolutionValue === "string" ? resolutionValue.trim().toUpperCase() : "";
  const isGptImage24K =
    isGptImage2Node && !isGptImage25Node &&
    normalizedResolutionValue === "4K";
  const resolvedAspectRatioOptions = React.useMemo(() => {
    if (!isGptImage24K) return aspectRatioOptions;
    const filtered = aspectRatioOptions.filter((ratio) =>
      GPT_IMAGE_2_4K_ASPECT_RATIO_SET.has(ratio)
    );
    return filtered.length > 0
      ? filtered
      : [...GPT_IMAGE_2_4K_SUPPORTED_ASPECT_RATIOS];
  }, [aspectRatioOptions, isGptImage24K]);
  const aspectRatioSelectOptions = React.useMemo(() => {
    const base = resolvedAspectRatioOptions.map((ratio) => ({
      value: ratio,
      label: ratio,
    }));
    return [{ value: "", label: lt("自动", "Auto") }, ...base];
  }, [isGptImage24K, isGptImage2Node, lt, resolvedAspectRatioOptions]);
  const googleSearchValue =
    typeof data.googleSearch === "boolean"
      ? data.googleSearch
      : Boolean(defaultData?.googleSearch);
  const googleImageSearchValue =
    typeof data.googleImageSearch === "boolean"
      ? data.googleImageSearch
      : Boolean(defaultData?.googleImageSearch);

  const rawFullValue = data.imageUrl || data.imageData;
  const fullAssetId = React.useMemo(() => parseFlowImageAssetRef(rawFullValue), [rawFullValue]);
  const fullAssetUrl = useFlowImageAssetUrl(fullAssetId);
  const fullSrc = fullAssetId ? fullAssetUrl || undefined : buildImageSrc(rawFullValue);

  const rawThumbValue = data.thumbnail;
  const thumbAssetId = React.useMemo(() => parseFlowImageAssetRef(rawThumbValue), [rawThumbValue]);
  const thumbAssetUrl = useFlowImageAssetUrl(thumbAssetId);
  const displaySrc = thumbAssetId
    ? thumbAssetUrl || fullSrc
    : buildImageSrc(rawThumbValue) || fullSrc;

  const [hover, setHover] = React.useState<string | null>(null);
  const [preview, setPreview] = React.useState(false);
  const [currentImageId, setCurrentImageId] = React.useState<string>("");
  const [aspectMenuOpen, setAspectMenuOpen] = React.useState(false);
  const [resolutionMenuOpen, setResolutionMenuOpen] = React.useState(false);
  const [qualityMenuOpen, setQualityMenuOpen] = React.useState(false);

  const borderColor = selected ? "#2563eb" : "#e5e7eb";
  const boxShadow = selected
    ? "0 0 0 2px rgba(37,99,235,0.12)"
    : "0 1px 2px rgba(0,0,0,0.04)";
  const isFlowDark = useFlowNodeDarkTheme();
  const imageInputCount = useStore((state) => {
    const edges = state.edges || [];
    return edges.filter((edge) => edge.target === id && edge.targetHandle === "img").length;
  });

  const projectId = useProjectContentStore((state) => state.projectId);
  const history = useImageHistoryStore((state) => state.history);
  const projectHistory = React.useMemo(() => {
    if (!projectId) return history;
    return history.filter((item) => {
      const pid = item.projectId ?? null;
      return pid === projectId || pid === null;
    });
  }, [history, projectId]);

  const allImages = React.useMemo(
    () =>
      projectHistory.map(
        (item) =>
          ({
            id: item.id,
            src: item.src,
            title: item.title,
            timestamp: item.timestamp,
          }) as ImageItem
      ),
    [projectHistory]
  );

  const stopNodeDrag = React.useCallback((event: React.SyntheticEvent) => {
    event.stopPropagation();
    const nativeEvent = (event as React.SyntheticEvent<any, Event>).nativeEvent as Event & {
      stopImmediatePropagation?: () => void;
    };
    nativeEvent.stopImmediatePropagation?.();
  }, []);

  const presetPromptValue =
    data.presetPrompt ??
    (typeof defaultData?.presetPrompt === "string" ? defaultData.presetPrompt : "") ??
    "";
  const updatePresetPrompt = React.useCallback(
    (value: string) => {
      window.dispatchEvent(
        new CustomEvent("flow:updateNodeData", {
          detail: { id, patch: { presetPrompt: value } },
        })
      );
    },
    [id]
  );

  const updateAspectRatio = React.useCallback(
    (value: string) => {
      window.dispatchEvent(
        new CustomEvent("flow:updateNodeData", {
          detail: { id, patch: { aspectRatio: value } },
        })
      );
    },
    [id]
  );

  const updateResolution = React.useCallback(
    (value: string) => {
      const patch: Record<string, unknown> = { resolution: value };
      const normalizedResolution =
        typeof value === "string" ? value.trim().toUpperCase() : "";
      if (resolvedNodeType === "gptImage2" && !isGptImage25Node && normalizedResolution === "4K") {
        const currentAspectRatio =
          typeof aspectRatioValue === "string" ? aspectRatioValue.trim() : "";
        if (!currentAspectRatio) {
          // auto: allow empty to pass through
        } else if (!GPT_IMAGE_2_4K_ASPECT_RATIO_SET.has(currentAspectRatio)) {
          patch.aspectRatio = GPT_IMAGE_2_4K_SUPPORTED_ASPECT_RATIOS[0];
        }
      }
      window.dispatchEvent(
        new CustomEvent("flow:updateNodeData", {
          detail: { id, patch },
        })
      );
    },
    [aspectRatioValue, id, resolvedNodeType, isGptImage25Node]
  );

  const normalizedQualityValue = React.useMemo<
    "auto" | "low" | "medium" | "high" | "xhigh" | "max"
  >(() => {
    const fallback = isGptImage25Node ? "high" : bananaImageRoute === "stable" ? "auto" : "medium";
    const candidate =
      typeof data.quality === "string"
        ? data.quality
        : typeof defaultData?.quality === "string"
        ? defaultData.quality
        : fallback;
    const normalized = candidate.trim().toLowerCase();
    if (isGptImage25Node && (normalized === "xhigh" || normalized === "max")) return normalized;
    if (normalized === "low") return "low";
    if (normalized === "medium") return "medium";
    if (normalized === "high") return "high";
    if (bananaImageRoute === "stable" && normalized === "auto") return "auto";
    return fallback;
  }, [bananaImageRoute, data.quality, defaultData?.quality, isGptImage25Node]);

  const updateQuality = React.useCallback(
    (value: "auto" | "low" | "medium" | "high" | "xhigh" | "max") => {
      window.dispatchEvent(
        new CustomEvent("flow:updateNodeData", {
          detail: { id, patch: { quality: value } },
        })
      );
    },
    [id]
  );

  React.useEffect(() => {
    if (!isGptImage2Node || isGptImage25Node) return;
    if (bananaImageRoute === "stable") return;
    if (
      normalizedQualityValue === "low" ||
      normalizedQualityValue === "medium" ||
      normalizedQualityValue === "high"
    ) {
      return;
    }
    window.dispatchEvent(
      new CustomEvent("flow:updateNodeData", {
        detail: { id, patch: { quality: "medium" } },
      })
    );
  }, [bananaImageRoute, id, isGptImage2Node, isGptImage25Node, normalizedQualityValue]);

  React.useEffect(() => {
    if (!isGptImage24K) return;
    const currentAspectRatio =
      typeof aspectRatioValue === "string" ? aspectRatioValue.trim() : "";
    if (currentAspectRatio === "") return;
    if (GPT_IMAGE_2_4K_ASPECT_RATIO_SET.has(currentAspectRatio)) return;
    window.dispatchEvent(
      new CustomEvent("flow:updateNodeData", {
        detail: {
          id,
          patch: { aspectRatio: GPT_IMAGE_2_4K_SUPPORTED_ASPECT_RATIOS[0] },
        },
      })
    );
  }, [aspectRatioValue, id, isGptImage24K]);

  React.useEffect(() => {
    if (!isGptImage2Node) return;
    if (normalizedResolutionValue === "1K" || normalizedResolutionValue === "2K" || normalizedResolutionValue === "4K") {
      return;
    }
    const fallbackResolution =
      resolutionOptions.find((value) => {
        const normalized = value.trim().toUpperCase();
        return normalized === "1K" || normalized === "2K" || normalized === "4K";
      }) || "1K";
    window.dispatchEvent(
      new CustomEvent("flow:updateNodeData", {
        detail: {
          id,
          patch: { resolution: fallbackResolution },
        },
      })
    );
  }, [id, isGptImage2Node, normalizedResolutionValue, resolutionOptions]);

  React.useEffect(() => {
    if (!isGptImage2Node) return;
    const currentAspectRatio =
      typeof aspectRatioValue === "string" ? aspectRatioValue.trim() : "";
    if (currentAspectRatio) return;
    return;
  }, [aspectRatioValue, id, isGptImage2Node, resolvedAspectRatioOptions]);

  const updateGoogleSearch = React.useCallback(
    (value: boolean) => {
      window.dispatchEvent(
        new CustomEvent("flow:updateNodeData", {
          detail: { id, patch: { googleSearch: value } },
        })
      );
    },
    [id]
  );

  const updateGoogleImageSearch = React.useCallback(
    (value: boolean) => {
      window.dispatchEvent(
        new CustomEvent("flow:updateNodeData", {
          detail: { id, patch: { googleImageSearch: value } },
        })
      );
    },
    [id]
  );

  const onRun = React.useCallback(() => {
    data.onRun?.(id);
  }, [data, id]);

  const onSend = React.useCallback(() => {
    data.onSend?.(id);
  }, [data, id]);

  const { credits: backendCredits } = useImageNodeCreditsPreview({
    nodeType: isGptImage25Node ? "gptImage25" : resolvedNodeType,
    aiProvider: resolvedProvider,
    bananaImageRoute,
    imageSize: resolutionValue || undefined,
    aspectRatio: aspectRatioValue || undefined,
    quality: normalizedQualityValue,
    referenceImageCount: imageInputCount,
    managedModelKey: data.managedModelKey,
    vendorKey: data.vendorKey,
    platformKey: data.platformKey,
    enabled: true,
  });
  const resolvedRunCredits =
    typeof backendCredits === "number" ? backendCredits : data.creditsPerCall;

  const handleImageChange = React.useCallback(
    (imageId: string) => {
      const selectedImage = allImages.find((item) => item.id === imageId);
      if (selectedImage) {
        setCurrentImageId(imageId);
      }
    },
    [allImages]
  );

  React.useEffect(() => {
    if (!preview) return;
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPreview(false);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [preview]);

  React.useEffect(() => {
    const handleGlobalMouseDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest?.(".video-dropdown")) {
        setAspectMenuOpen(false);
        setResolutionMenuOpen(false);
        setQualityMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", handleGlobalMouseDown);
    return () => window.removeEventListener("mousedown", handleGlobalMouseDown);
  }, []);

  const currentAspectLabel = React.useMemo(() => {
    const current = aspectRatioSelectOptions.find((option) => option.value === aspectRatioValue);
    return current?.label || aspectRatioValue || lt("自动", "Auto");
  }, [aspectRatioSelectOptions, aspectRatioValue, lt]);

  const currentResolutionLabel = React.useMemo(() => {
    const current = resolutionOptions.find(
      (option) => option.trim().toUpperCase() === normalizedResolutionValue
    );
    return current || resolutionValue || "1K";
  }, [normalizedResolutionValue, resolutionOptions, resolutionValue]);
  const currentQualityOption = React.useMemo(() => {
    return (
      gptImage2QualityOptions.find((option) => option.value === normalizedQualityValue) ||
      gptImage2QualityOptions[0]
    );
  }, [gptImage2QualityOptions, normalizedQualityValue]);
  const getDropdownItemStyle = React.useCallback(
    (isActive: boolean): React.CSSProperties => {
      if (isFlowDark) {
        return {
          padding: "6px 10px",
          borderRadius: 8,
          border: `1px solid ${isActive ? "#6b7280" : "#4b5563"}`,
          background: isActive ? "#5b5b5b" : "#2f3136",
          color: "#f3f4f6",
          fontSize: 12,
          textAlign: "left",
          cursor: "pointer",
        };
      }
      return {
        padding: "6px 10px",
        borderRadius: 8,
        border: `1px solid ${isActive ? "#2563eb" : "#e5e7eb"}`,
        background: isActive ? "#eff6ff" : "#fff",
        color: isActive ? "#1d4ed8" : "#111827",
        fontSize: 12,
        textAlign: "left",
        cursor: "pointer",
      };
    },
    [isFlowDark]
  );

  return (
    <FlowResizableNodeShell
      id={id}
      data={data}
      selected={selected}
      defaultWidth={260}
      defaultHeight={200}
      minWidth={180}
      minHeight={120}
      style={{
        padding: 8,
        background: "#fff",
        border: `1px solid ${borderColor}`,
        borderRadius: 8,
        boxShadow,
        transition: "border-color 0.15s ease, box-shadow 0.15s ease",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: 6,
        }}
      >
        <div style={{ fontWeight: 600 }}>{titleEn}</div>
        <div style={{ display: "flex", gap: 6 }}>
          <button
            onClick={onRun}
            disabled={pendingImage || status === "running"}
            className='run-btn-with-credit'
            style={{
              fontSize: 12,
              padding: "4px 8px",
              background: pendingImage || status === "running" ? "#e5e7eb" : "#111827",
              color: "#fff",
              borderRadius: 6,
              border: "none",
              cursor: pendingImage || status === "running" ? "not-allowed" : "pointer",
            }}
          >
            {pendingImage ? lt("暂停","Paused") : status === "running" ? (
              <span className='run-text-trigger'>Running...</span>
            ) : (
              <>
                <span className='run-text-trigger'>Run</span>
                <RunCreditBadge credits={resolvedRunCredits} runButton />
              </>
            )}
          </button>
          <button
            onClick={onSend}
            disabled={!(data.imageData || data.imageUrl)}
            title={
              !(data.imageData || data.imageUrl)
                ? lt("无可发送的图像", "No image to send")
                : lt("发送到画布", "Send to canvas")
            }
            style={{
              fontSize: 12,
              padding: "4px 8px",
              background: !(data.imageData || data.imageUrl) ? "#e5e7eb" : "#111827",
              color: "#fff",
              borderRadius: 6,
              border: "none",
              cursor: !(data.imageData || data.imageUrl) ? "not-allowed" : "pointer",
            }}
          >
            <SendIcon size={14} strokeWidth={2} />
          </button>
        </div>
      </div>

      <div style={{ marginBottom: 8 }}>
        <label
          style={{
            display: "block",
            fontSize: 12,
            color: "#6b7280",
            marginBottom: 2,
          }}
        >
          {lt("预设提示词", "Preset prompt")}
        </label>
        <input
          value={presetPromptValue}
          onChange={(event) => updatePresetPrompt(event.target.value)}
          placeholder={lt("生成时自动拼接在提示词前", "Auto-prepended before the prompt during generation")}
          style={{
            width: "100%",
            fontSize: 12,
            padding: "4px 6px",
            borderRadius: 6,
            border: "1px solid #e5e7eb",
            outline: "none",
            background: "#fff",
          }}
          onPointerDownCapture={stopNodeDrag}
          onPointerDown={stopNodeDrag}
          onMouseDownCapture={stopNodeDrag}
          onMouseDown={stopNodeDrag}
        />
        <div style={{ fontSize: 11, color: "#9ca3af", marginTop: 2 }}>
          {lt("会在 TextPrompt 输入前自动添加", "Will be automatically added before TextPrompt input")}
        </div>
      </div>

      <div className='video-dropdown' style={{ marginBottom: 8, position: "relative" }}>
        <label style={{ display: "block", fontSize: 12, color: "#6b7280", marginBottom: 2 }}>
          {lt("宽高比", "Aspect ratio")}
        </label>
        <button
          type='button'
            onClick={(event) => {
              event.stopPropagation();
              setQualityMenuOpen(false);
              setResolutionMenuOpen(false);
              setAspectMenuOpen((open) => !open);
            }}
          onPointerDownCapture={stopNodeDrag}
          onMouseDownCapture={stopNodeDrag}
          style={{
            width: "100%",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "6px 10px",
            borderRadius: 8,
            border: "1px solid #e5e7eb",
            background: "#fff",
            fontSize: 12,
            cursor: "pointer",
          }}
          title={lt("选择宽高比", "Select aspect ratio")}
        >
          <span>{currentAspectLabel}</span>
          <span style={{ fontSize: 16, lineHeight: 1 }}>{aspectMenuOpen ? "▴" : "▾"}</span>
        </button>
        {aspectMenuOpen && (
          <div
            className='video-dropdown-menu'
            onClick={(event) => event.stopPropagation()}
            onPointerDownCapture={stopNodeDrag}
            onMouseDownCapture={stopNodeDrag}
            style={{
              position: "absolute",
              zIndex: 20,
              top: "calc(100% + 4px)",
              left: 0,
              right: 0,
              background: "#fff",
              border: "1px solid #e5e7eb",
              borderRadius: 8,
              padding: 8,
              boxShadow: "0 8px 16px rgba(15,23,42,0.08)",
            }}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {aspectRatioSelectOptions.map((option) => {
                const isActive = option.value === aspectRatioValue;
                return (
                  <button
                    key={option.value || "auto"}
                    type='button'
                    onClick={() => {
                      updateAspectRatio(option.value);
                      setAspectMenuOpen(false);
                    }}
                    style={getDropdownItemStyle(isActive)}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {showResolutionSelector && resolutionOptions.length > 0 ? (
        <div className='video-dropdown' style={{ marginBottom: 8, position: "relative" }}>
          <label style={{ display: "block", fontSize: 12, color: "#6b7280", marginBottom: 2 }}>
            {lt("分辨率", "Resolution")}
          </label>
          <button
            type='button'
            onClick={(event) => {
              event.stopPropagation();
              setQualityMenuOpen(false);
              setAspectMenuOpen(false);
              setResolutionMenuOpen((open) => !open);
            }}
            onPointerDownCapture={stopNodeDrag}
            onMouseDownCapture={stopNodeDrag}
            style={{
              width: "100%",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "6px 10px",
              borderRadius: 8,
              border: "1px solid #e5e7eb",
              background: "#fff",
              fontSize: 12,
              cursor: "pointer",
            }}
            title={lt("选择分辨率", "Select resolution")}
          >
            <span>{currentResolutionLabel}</span>
            <span style={{ fontSize: 16, lineHeight: 1 }}>{resolutionMenuOpen ? "▴" : "▾"}</span>
          </button>
          {resolutionMenuOpen && (
            <div
              className='video-dropdown-menu'
              onClick={(event) => event.stopPropagation()}
              onPointerDownCapture={stopNodeDrag}
              onMouseDownCapture={stopNodeDrag}
              style={{
                position: "absolute",
                zIndex: 20,
                top: "calc(100% + 4px)",
                left: 0,
                right: 0,
                background: "#fff",
                border: "1px solid #e5e7eb",
                borderRadius: 8,
                padding: 8,
                boxShadow: "0 8px 16px rgba(15,23,42,0.08)",
              }}
            >
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {resolutionOptions.map((option) => {
                  const normalizedOption = option.trim().toUpperCase();
                  const isActive = normalizedOption === normalizedResolutionValue;
                  return (
                    <button
                      key={option}
                      type='button'
                      onClick={() => {
                        updateResolution(option);
                        setResolutionMenuOpen(false);
                      }}
                      style={getDropdownItemStyle(isActive)}
                    >
                      {option}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      ) : null}

      {pendingImage && <div role="status" className="mb-2 text-xs">{lt("原模型已下架，请重新选择。", "Select a replacement model.")}</div>}
      {isLinglongGptImage && (
        <label className="mb-2 block text-xs">
          {lt("图像模型", "Image model")}
          <select
            className="nodrag mt-1 block w-full rounded border px-2 py-1"
            value={pendingImage ? "" : data.linglongImageModel ??
              (bananaImageRoute === "stable" ? "gpt-image-2.6-sunburst" : "gpt-image-2.6-flare")}
            onChange={(event) => window.dispatchEvent(new CustomEvent("flow:updateNodeData", {
              detail: { id, patch: { linglongImageModel: event.target.value } },
            }))}
          >
            {pendingImage && <option disabled value="">{lt("请选择模型", "Select a model")}</option>}
            <option value="gpt-image-2.6-flare">GPT Image 2.6 Flare</option>
            <option value="gpt-image-2.6-sunburst">GPT Image 2.6 Sunburst</option>
          </select>
        </label>
      )}
      {showGptImage2QualitySelector ? (
        <div className='video-dropdown' style={{ marginBottom: 8, position: "relative" }}>
          <label style={{ display: "block", fontSize: 12, color: "#6b7280", marginBottom: 2 }}>
            {lt("图片质量", "Image quality")}
          </label>
          <button
            type='button'
            onClick={(event) => {
              event.stopPropagation();
              setAspectMenuOpen(false);
              setResolutionMenuOpen(false);
              setQualityMenuOpen((open) => !open);
            }}
            onPointerDownCapture={stopNodeDrag}
            onMouseDownCapture={stopNodeDrag}
            style={{
              width: "100%",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "6px 10px",
              borderRadius: 8,
              border: "1px solid #e5e7eb",
              background: "#fff",
              fontSize: 12,
              cursor: "pointer",
            }}
            title={lt("选择图片质量", "Select image quality")}
          >
            <span>{currentQualityOption.title}</span>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                width: 16,
                fontSize: 16,
                lineHeight: 1,
              }}
            >
              {qualityMenuOpen ? "▴" : "▾"}
            </span>
          </button>
          {qualityMenuOpen && (
            <div
              className='video-dropdown-menu'
              onClick={(event) => event.stopPropagation()}
              onPointerDownCapture={stopNodeDrag}
              onMouseDownCapture={stopNodeDrag}
              style={{
                position: "absolute",
                zIndex: 20,
                top: "calc(100% + 4px)",
                left: 0,
                right: 0,
                background: "#fff",
                border: "1px solid #e5e7eb",
                borderRadius: 8,
                padding: 8,
                boxShadow: "0 8px 16px rgba(15,23,42,0.08)",
              }}
            >
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {gptImage2QualityOptions.map((option) => {
                  const isActive = option.value === normalizedQualityValue;
                  return (
                    <button
                      key={option.value}
                      type='button'
                      onClick={() => {
                        updateQuality(option.value);
                        setQualityMenuOpen(false);
                      }}
                      style={getDropdownItemStyle(isActive)}
                    >
                      <div style={{ fontWeight: 600 }}>{option.title}</div>
                      <div style={{ fontSize: 11, opacity: 0.85 }}>
                        {/* {lt(option.descZh ?? option.descEn, option.descEn)} */}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      ) : null}

      {(showGoogleSearch || showGoogleImageSearch) && (
        <div style={{ marginBottom: 8, display: "flex", gap: 12 }}>
          {showGoogleSearch ? (
            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: 4,
                fontSize: 12,
                color: "#6b7280",
                cursor: "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={googleSearchValue}
                onChange={(event) => updateGoogleSearch(event.target.checked)}
                onPointerDownCapture={stopNodeDrag}
                onMouseDownCapture={stopNodeDrag}
              />
              {lt("文本搜索", "Text search")}
            </label>
          ) : null}
          {showGoogleImageSearch ? (
            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: 4,
                fontSize: 12,
                color: "#6b7280",
                cursor: "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={googleImageSearchValue}
                onChange={(event) => updateGoogleImageSearch(event.target.checked)}
                onPointerDownCapture={stopNodeDrag}
                onMouseDownCapture={stopNodeDrag}
              />
              {lt("图片搜索", "Image search")}
            </label>
          ) : null}
        </div>
      )}

      <div
        onDoubleClick={() => fullSrc && setPreview(true)}
        style={{
          width: "100%",
          height: 160,
          borderRadius: 6,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          overflow: "hidden",
          ...flowImagePreviewWell(isFlowDark, {
            background: "#fff",
            border: "1px solid #eef0f2",
          }),
        }}
        title={displaySrc ? lt("双击预览", "Double click to preview") : undefined}
      >
        {displaySrc ? (
          <SmartImage
            src={displaySrc}
            alt=""
            style={{
              width: "100%",
              height: "100%",
              objectFit: "contain",
              background: flowLetterboxBackground(isFlowDark),
            }}
          />
        ) : (
          <span style={{ fontSize: 12, color: "#9ca3af" }}>{lt("等待生成", "Waiting for generation")}</span>
        )}
      </div>
      <GenerationProgressBar status={status} simulateDurationMs={15 * 60 * 1000} />
      {status === "failed" && error && (
        <div
          style={{
            fontSize: 12,
            color: "#ef4444",
            marginTop: 4,
            whiteSpace: "pre-wrap",
          }}
        >
          {error}
        </div>
      )}

      <Handle
        type="target"
        position={Position.Left}
        id="img"
        style={{ top: "35%" }}
        onMouseEnter={() => setHover("img-in")}
        onMouseLeave={() => setHover(null)}
      />
      <Handle
        type="target"
        position={Position.Left}
        id="text"
        style={{ top: "65%" }}
        onMouseEnter={() => setHover("prompt-in")}
        onMouseLeave={() => setHover(null)}
      />
      <Handle
        type="source"
        position={Position.Right}
        id="img"
        style={{ top: "50%" }}
        onMouseEnter={() => setHover("img-out")}
        onMouseLeave={() => setHover(null)}
      />

      {hover === "img-in" && (
        <div
          className="flow-tooltip"
          style={{ left: -8, top: "35%", transform: "translate(-100%, -50%)" }}
        >
          image
        </div>
      )}
      {hover === "prompt-in" && (
        <div
          className="flow-tooltip"
          style={{ left: -8, top: "65%", transform: "translate(-100%, -50%)" }}
        >
          prompt
        </div>
      )}
      {hover === "img-out" && (
        <div
          className="flow-tooltip"
          style={{ right: -8, top: "50%", transform: "translate(100%, -50%)" }}
        >
          image
        </div>
      )}

      <ImagePreviewModal
        isOpen={preview}
        imageSrc={fullSrc || ""}
        imageTitle={lt("全局图片预览", "Global image preview")}
        onClose={() => {
          setPreview(false);
          setCurrentImageId("");
        }}
        imageCollection={allImages}
        onImageChange={handleImageChange}
      />
      {typeof maxReferenceImages === "number" ? (
        <div style={{ marginTop: 4, fontSize: 11, color: "#9ca3af" }}>
          {lt("参考图上限", "Reference max")}: {maxReferenceImages}
        </div>
      ) : null}
    </FlowResizableNodeShell>
  );
}

export default React.memo(Nano2NodeInner);
