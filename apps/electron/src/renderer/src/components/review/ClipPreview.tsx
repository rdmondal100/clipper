import { useEffect, useRef, useState, type RefObject } from "react";
import { VideoOff } from "lucide-react";
import { BORDER, captionAnchor, facecamPanels, isCorner } from "@shared/facecam";
import { LANGUAGES } from "@shared/languages";
import { xAt } from "@shared/reframe";
import type { ClipDetail } from "@shared/types";
import { strings } from "../../lib/strings";

const OUTPUT = { width: 1080, height: 1920 }; // the rendered frame the overlay is scaled from
const CAPTION_SAFE_BOTTOM = 420; // SPEC-100 youtube-shorts preset; close enough for a preview

// SPEC-150: the proxy drawn through the clip's reframe layout, so the preview frames like the export
function drawFrame(canvas: HTMLCanvasElement, video: HTMLVideoElement, clip: ClipDetail, t: number) {
  const ctx = canvas.getContext("2d");
  if (!ctx || video.videoWidth === 0) return;
  const { width: w, height: h } = canvas;
  const sourceWidth = clip.reframe?.sourceWidth ?? video.videoWidth;
  const k = video.videoWidth / sourceWidth; // source pixels → proxy pixels
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, w, h);
  const reframe = clip.reframe;
  const [first, second] = reframe?.crops ?? [];
  if (reframe?.layout === "split" && first && second) {
    for (const [index, crop] of [first, second].entries()) {
      ctx.drawImage(video, (crop.keyframes[0]?.x ?? 0) * k, crop.y * k, crop.width * k, crop.height * k, 0, (index * h) / 2, w, h / 2);
    }
    return;
  }
  // SPEC-085 R9: the same panels render uses, scaled to the canvas
  if (reframe?.layout === "facecam" && first && second) {
    const placement = reframe.placement ?? "top";
    const s = w / OUTPUT.width;
    const { cam, game } = facecamPanels(placement, { ...OUTPUT, safeBottom: CAPTION_SAFE_BOTTOM });
    const draw = (crop: typeof first, rect: { x: number; y: number; width: number; height: number }) =>
      ctx.drawImage(video, (crop.keyframes[0]?.x ?? 0) * k, crop.y * k, crop.width * k, crop.height * k, rect.x * s, rect.y * s, rect.width * s, rect.height * s);
    draw(second, game);
    if (isCorner(placement)) {
      ctx.fillStyle = "#fff";
      ctx.fillRect(cam.x * s, cam.y * s, cam.width * s, cam.height * s);
      draw(first, { x: cam.x + BORDER, y: cam.y + BORDER, width: cam.width - 2 * BORDER, height: cam.height - 2 * BORDER });
    } else {
      draw(first, cam);
    }
    return;
  }
  if (reframe?.layout === "fit-blur") {
    const cover = Math.max(w / video.videoWidth, h / video.videoHeight);
    ctx.filter = "blur(18px) brightness(0.88)";
    ctx.drawImage(video, (w - video.videoWidth * cover) / 2, (h - video.videoHeight * cover) / 2, video.videoWidth * cover, video.videoHeight * cover);
    ctx.filter = "none";
    const fit = w / video.videoWidth;
    ctx.drawImage(video, 0, (h - video.videoHeight * fit) / 2, w, video.videoHeight * fit);
    return;
  }
  if (first) {
    ctx.drawImage(video, xAt(first.keyframes, t) * k, first.y * k, first.width * k, first.height * k, 0, 0, w, h);
    return;
  }
  // an M1 project without reframe: the centred 9:16 window
  const cropWidth = Math.min(video.videoWidth, (video.videoHeight * 9) / 16);
  ctx.drawImage(video, (video.videoWidth - cropWidth) / 2, 0, cropWidth, video.videoHeight, 0, 0, w, h);
}

// the page on screen at clip time t, with the lit word (SPEC-090 R7), drawn as real text in the
// bundled caption font so Bangla/Hindi shape like the burned-in result (R4)
function CaptionOverlay({ clip, t, height }: { clip: ClipDetail; t: number; height: number }) {
  const page = clip.pages.find((item) => t >= item.start && t < item.end);
  if (!page) return null;
  const style = clip.captionStyle;
  const info = LANGUAGES[clip.language];
  const scale = height / OUTPUT.height;
  const fontSize = style.fontSize * info.captionFontScale * scale;
  const flat = (page.lineWords ?? []).flat();
  let active = -1;
  flat.forEach((word, index) => {
    if (word.start <= t) active = index;
  });
  const lines = page.lineWords ?? page.lines.map((line) => line.split(" ").map((text) => ({ text, start: page.start })));
  // SPEC-085 R7: the same anchor the captions stage writes into the .ass
  const anchor = captionAnchor(clip.reframe?.layout, clip.reframe?.placement, { ...OUTPUT, safeBottom: CAPTION_SAFE_BOTTOM });
  let index = 0;
  return (
    <div
      className="pointer-events-none absolute inset-x-0 flex justify-center px-[6%]"
      style={anchor.position === "seam" ? { top: "50%", transform: "translateY(-50%)" } : anchor.position === "top" ? { top: anchor.y * scale } : { bottom: anchor.marginV * scale }}
    >
      <p
        lang={clip.language}
        className="text-center font-bold leading-tight"
        style={{
          fontFamily: `"${info.captionFont.family}"`,
          fontSize,
          color: `#${style.text}`,
          lineHeight: info.script === "Latn" ? 1.18 : 1.36, // bn/hi get the +15% spacing (SPEC-090)
          ...(style.box
            ? { background: `color-mix(in srgb, #${style.box.colour} ${Math.round(style.box.opacity * 100)}%, transparent)`, padding: `${style.box.padding * scale}px ${style.box.padding * scale * 1.4}px` }
            : { WebkitTextStroke: `${style.outlineWidth * scale * 2}px #${style.outline}`, paintOrder: "stroke fill" }),
        }}
      >
        {lines.map((line, lineIndex) => (
          <span key={lineIndex} className="block">
            {line.map((word, wordIndex) => {
              const lit = style.highlight !== null && index++ === active;
              return (
                <span key={wordIndex}>
                  {wordIndex > 0 ? " " : null}
                  <span style={lit ? { color: `#${style.highlight}` } : undefined}>{word.text}</span>
                </span>
              );
            })}
          </span>
        ))}
      </p>
    </div>
  );
}

type PreviewProps = {
  clip: ClipDetail;
  videoRef: RefObject<HTMLVideoElement | null>;
  time: number; // source timeline
  onTime: (time: number) => void;
};

// SPEC-150 layout: centre preview, 9:16, played from the clip's start to its end
function ClipPreview({ clip, videoRef, time, onTime }: PreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const clipRef = useRef(clip);
  clipRef.current = clip;

  useEffect(() => {
    let frame = 0;
    const loop = () => {
      const video = videoRef.current;
      const canvas = canvasRef.current;
      const current = clipRef.current;
      if (video && canvas) {
        if (!video.paused && video.currentTime >= current.end) {
          video.pause();
          video.currentTime = current.start;
        }
        drawFrame(canvas, video, current, video.currentTime - current.start);
        onTime(video.currentTime);
      }
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [videoRef, onTime]);

  // a new clip always starts at its start; a trim only moves the playhead if it fell outside
  const shownClip = useRef(clip.id);
  useEffect(() => {
    const video = videoRef.current;
    const switched = shownClip.current !== clip.id;
    shownClip.current = clip.id;
    if (video && (switched || video.currentTime < clip.start || video.currentTime > clip.end)) video.currentTime = clip.start;
  }, [clip.id, clip.start, clip.end, videoRef]);

  // fits a 1366×768 screen with the trim bar below; the overlay scales from the measured height
  const boxRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(480);
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const observer = new ResizeObserver(([entry]) => setHeight(entry?.contentRect.height ?? 480));
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={boxRef} className="relative mx-auto aspect-[9/16] h-[min(560px,58vh)] overflow-hidden rounded-xl bg-black shadow-sm">
      {clip.proxy ? (
        <>
          <video ref={videoRef} src={clip.proxy} preload="auto" className="hidden" onLoadedMetadata={(event) => (event.currentTarget.currentTime = clip.start)} />
          <canvas ref={canvasRef} width={540} height={960} className="size-full" />
          <CaptionOverlay clip={clip} t={time - clip.start} height={height} />
        </>
      ) : (
        <div className="flex size-full flex-col items-center justify-center gap-2 p-6 text-center text-sm text-white/70">
          <VideoOff className="size-6" />
          {strings.review.noProxy}
        </div>
      )}
    </div>
  );
}

export { ClipPreview };
