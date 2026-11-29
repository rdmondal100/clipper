import { cp, rename, rm } from "node:fs/promises";

// SPEC-155 R21: rename on one drive; across drives rename fails with EXDEV, so copy instead
async function moveFolder(from: string, to: string, afterCopy: () => void = () => {}) {
  try {
    await rename(from, to);
    afterCopy();
    return;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
  }
  try {
    await cp(from, to, { recursive: true, errorOnExist: true, force: false });
  } catch (error) {
    await rm(to, { recursive: true, force: true }); // a half copy must not look like a project
    throw error;
  }
  afterCopy();
  // the old folder goes only once the row points at the copy (R21)
  await rm(from, { recursive: true, force: true });
}

export { moveFolder };
