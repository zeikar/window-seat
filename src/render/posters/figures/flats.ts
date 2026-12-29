import { POSTER_FIGURES } from '../../../palette';
import { cssInks, type Drawing } from './kit';

const C = cssInks(POSTER_FIGURES.flats);

export const FLATS: Drawing = {
  sky: (k, g) => {
    g.fillStyle = k.linear(0, 0, 0, 1024, C.sky.high, C.sky.low);
    g.fillRect(0, 0, 1536, 1024);
  },
};
