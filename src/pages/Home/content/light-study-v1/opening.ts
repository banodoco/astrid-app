// The opening can play before the editor graph arrives. Keep its identity
// shared with the authored package, without importing the rest of the film.
export const FIRST_LIGHT = Object.freeze({
  videoUrl: `${import.meta.env.BASE_URL}astrid/light-study/first-light.mp4`,
  duration: 8,
  sha256: '3d29a7834b8fafb27fe9cad0ab4fe21bbda9e7bf7c8a6f3cdcac2714eca0fc40',
});
