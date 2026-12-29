import { POSTER_FIGURES } from '../../../palette';
import { cssInks, type Drawing } from './kit';

const C = cssInks(POSTER_FIGURES.manners);

export const MANNERS: Drawing = {
  ground: (k, g) => {
    g.fillStyle = k.linear(0, 0, 0, 1024, C.ground.high, C.ground.low);
    g.fillRect(0, 0, 1536, 1024);
  },
};
