export type VideoShape = "vertical" | "horizontal" | "square";
export type FitMode = "cover" | "contain";

export interface VideoDimensions {
  width: number;
  height: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const DEFAULT_VERTICAL_ASPECT = 9 / 16;
export const DEFAULT_HORIZONTAL_ASPECT = 16 / 9;

/**
 * A vertical video fills the screen only when its aspect is within this share of
 * the screen's; beyond that faces and burned-in text start to get cut off.
 */
export const MAX_COVER_CROP = 0.1;
/** Burned-in captions can sit at the edges, so they only fill on a near-exact match. */
const BURNED_IN_MAX_CROP = 0.02;

export function aspectOf(dims: Partial<VideoDimensions> | null | undefined): number | null {
  if (!dims?.width || !dims?.height || dims.width <= 0 || dims.height <= 0) return null;
  return dims.width / dims.height;
}

export function shapeOf(aspect: number): VideoShape {
  if (aspect > 1.05) return "horizontal";
  if (aspect < 0.95) return "vertical";
  return "square";
}

/**
 * Per-episode aspect: stored/Bunny dimensions first, then what the loaded video
 * reports, then the series default.
 */
export function resolveEpisodeAspect(params: {
  stored?: Partial<VideoDimensions> | null;
  measured?: Partial<VideoDimensions> | null;
  seriesOrientation?: "vertical" | "landscape" | null;
}): number {
  return (
    aspectOf(params.stored) ??
    aspectOf(params.measured) ??
    (params.seriesOrientation === "landscape" ? DEFAULT_HORIZONTAL_ASPECT : DEFAULT_VERTICAL_ASPECT)
  );
}

/** Share of the picture that cover would cut off in a box of the given aspect. */
export function coverCropFraction(videoAspect: number, boxAspect: number): number {
  if (videoAspect <= 0 || boxAspect <= 0) return 0;
  return 1 - Math.min(boxAspect / videoAspect, videoAspect / boxAspect);
}

export function decideFit(params: {
  videoAspect: number;
  boxWidth: number;
  boxHeight: number;
  burnedInCaptions?: boolean;
}): FitMode {
  const { videoAspect, boxWidth, boxHeight } = params;
  if (boxWidth <= 0 || boxHeight <= 0) return "contain";
  const boxAspect = boxWidth / boxHeight;
  if (shapeOf(videoAspect) !== "vertical" || shapeOf(boxAspect) !== "vertical") return "contain";
  const crop = coverCropFraction(videoAspect, boxAspect);
  return crop <= (params.burnedInCaptions ? BURNED_IN_MAX_CROP : MAX_COVER_CROP) ? "cover" : "contain";
}

/** The part of the box where the picture is actually visible. */
export function pictureRect(params: {
  boxWidth: number;
  boxHeight: number;
  videoAspect: number;
  fit: FitMode;
  align?: "center" | "top";
  topOffset?: number;
}): Rect {
  const { boxWidth, boxHeight, videoAspect, fit } = params;
  if (fit === "cover" || boxWidth <= 0 || boxHeight <= 0 || videoAspect <= 0) {
    return { x: 0, y: 0, width: boxWidth, height: boxHeight };
  }
  const boxAspect = boxWidth / boxHeight;
  if (videoAspect >= boxAspect) {
    const height = boxWidth / videoAspect;
    const y =
      params.align === "top"
        ? Math.min(params.topOffset ?? 0, boxHeight - height)
        : (boxHeight - height) / 2;
    return { x: 0, y, width: boxWidth, height };
  }
  const width = boxHeight * videoAspect;
  return { x: (boxWidth - width) / 2, y: 0, width, height: boxHeight };
}

export type PhoneMode = "portrait-fill" | "portrait-letterbox" | "landscape-video" | "landscape-vertical";

export interface PhoneLayout {
  mode: PhoneMode;
  fit: FitMode;
  picture: Rect;
  /** Series title / episode / description fit below the picture instead of over it. */
  infoBelowPicture: boolean;
  showFullscreenButton: boolean;
  swipeEnabled: boolean;
  /** Double-tap on the left/right third skips instead of liking. */
  doubleTapSkips: boolean;
}

/** Room needed under a letterboxed picture for title, episode and two lines of text. */
const INFO_BLOCK_MIN_HEIGHT = 132;
/** Action row + info block; the picture and this group are centred together. */
const INFO_GROUP_HEIGHT = 200;

export function decidePhoneLayout(params: {
  videoAspect: number;
  viewportWidth: number;
  viewportHeight: number;
  burnedInCaptions?: boolean;
  safeTop?: number;
}): PhoneLayout {
  const { videoAspect, viewportWidth: w, viewportHeight: h } = params;
  const landscapeDevice = w > h;
  const shape = shapeOf(videoAspect);

  if (landscapeDevice) {
    if (shape === "horizontal") {
      const fit = decideFit({ videoAspect, boxWidth: w, boxHeight: h, burnedInCaptions: params.burnedInCaptions });
      return {
        mode: "landscape-video",
        fit,
        picture: pictureRect({ boxWidth: w, boxHeight: h, videoAspect, fit }),
        infoBelowPicture: false,
        showFullscreenButton: false,
        swipeEnabled: false,
        doubleTapSkips: true,
      };
    }
    return {
      mode: "landscape-vertical",
      fit: "contain",
      picture: pictureRect({ boxWidth: w, boxHeight: h, videoAspect, fit: "contain" }),
      infoBelowPicture: false,
      showFullscreenButton: false,
      swipeEnabled: true,
      doubleTapSkips: false,
    };
  }

  if (shape === "horizontal") {
    const height = w / videoAspect;
    const centeredY = (h - height) / 2;
    const topReserve = (params.safeTop ?? 0) + 56;
    const infoBelow = h - height >= topReserve + INFO_BLOCK_MIN_HEIGHT;
    const groupY = (h - height - INFO_GROUP_HEIGHT) / 2;
    const y = infoBelow
      ? Math.min(Math.max(groupY, topReserve), h - height - INFO_BLOCK_MIN_HEIGHT)
      : centeredY;
    return {
      mode: "portrait-letterbox",
      fit: "contain",
      picture: { x: 0, y, width: w, height },
      infoBelowPicture: infoBelow,
      showFullscreenButton: true,
      swipeEnabled: true,
      doubleTapSkips: false,
    };
  }

  const fit = decideFit({ videoAspect, boxWidth: w, boxHeight: h, burnedInCaptions: params.burnedInCaptions });
  return {
    mode: fit === "cover" ? "portrait-fill" : "portrait-letterbox",
    fit,
    picture: pictureRect({ boxWidth: w, boxHeight: h, videoAspect, fit }),
    infoBelowPicture: false,
    showFullscreenButton: false,
    swipeEnabled: true,
    doubleTapSkips: false,
  };
}

export interface DesktopStage {
  width: number;
  height: number;
  shape: VideoShape;
}

/**
 * Desktop stage: vertical episodes get a tall 9:16 stage using most of the
 * height; horizontal ones a wide 16:9 stage (wider still in theater mode).
 */
export function decideDesktopStage(params: {
  videoAspect: number;
  availableWidth: number;
  availableHeight: number;
  theater?: boolean;
}): DesktopStage {
  const { videoAspect, availableWidth: aw, availableHeight: ah } = params;
  const shape = shapeOf(videoAspect);
  if (shape === "horizontal") {
    const stageAspect = Math.max(16 / 9, Math.min(videoAspect, 2.4));
    const maxHeight = params.theater ? ah * 0.86 : ah * 0.8;
    let width = aw;
    let height = width / stageAspect;
    if (height > maxHeight) {
      height = maxHeight;
      width = height * stageAspect;
    }
    return { width: Math.round(width), height: Math.round(height), shape };
  }
  const stageAspect = shape === "square" ? 1 : 9 / 16;
  let height = ah;
  let width = height * stageAspect;
  if (width > aw) {
    width = aw;
    height = width / stageAspect;
  }
  return { width: Math.round(width), height: Math.round(height), shape };
}

/** Phone turned sideways during a horizontal episode → landscape viewing. */
export function shouldEnterLandscape(params: {
  videoAspect: number;
  isPhone: boolean;
  viewportWidth: number;
  viewportHeight: number;
}): boolean {
  return (
    params.isPhone &&
    params.viewportWidth > params.viewportHeight &&
    shapeOf(params.videoAspect) === "horizontal"
  );
}
