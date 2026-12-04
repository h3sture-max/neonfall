// Build-time configuration.
// - Served by the Node server (default): everything is online.
// - Static hosting (GitHub Pages): the Pages workflow rewrites this file with
//   offline: true so the game runs single-player only, without a server.
//   onlineUrl, when set, links players to the full online version.
export const CONFIG = {
  offline: false,
  onlineUrl: '',
};
