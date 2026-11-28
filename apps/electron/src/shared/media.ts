// SPEC-130 R5: media://project/<projectId>/<project-relative path>, each segment URL-encoded
const MEDIA_SCHEME = "media";

function mediaUrl(projectId: string, relativePath: string) {
  const segments = relativePath.split("/").filter((segment) => segment !== "").map(encodeURIComponent);
  return `${MEDIA_SCHEME}://project/${encodeURIComponent(projectId)}/${segments.join("/")}`;
}

export { MEDIA_SCHEME, mediaUrl };
