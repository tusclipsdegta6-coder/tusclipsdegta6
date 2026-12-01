/**
 * Formato de produccion: 4:3 (1440x1080), aprobado por el dueno el 25/11/2026
 * despues de compararlo con el 16:9 y con el vertical 9:16 de antes.
 *
 * El video nitido va en una franja horizontal a todo el ancho, empezando en
 * BAND_Y; arriba queda el titular y abajo los subtitulos, siempre fuera de la
 * imagen. Se recorta el 20 % inferior del original (subtitulos quemados del
 * juego o del streamer), asi que la franja mide 1440 / 2.222 = 648 px.
 */
export const FRAME = {
  width: 1440,
  height: 1080,
  bandY: 170,
  bandHeight: 648,
  // Margenes y tamanos de letra de referencia (los usa src/subtitles.js).
  margin: 60,
};
