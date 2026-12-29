import { Texture, Vector2, type DataTexture, type WebGLRenderer } from 'three';
import type { SendCell } from '../fronts/Fronts';
import type { PosterUpload } from './Posters';

type Sender = Pick<WebGLRenderer, 'initTexture' | 'copyTextureToTexture'>;
const place = new Vector2();

/** A cell's picture into a texture, its upper left at (x, y) of the picture behind it; its smaller levels too, with the `last`. */
function send(renderer: Sender, texture: Texture, cell: ImageData, x: number, y: number, last: boolean): void {
  const { height } = texture.image as { height: number };
  // The smaller levels once, after the last cell.
  texture.mipmapsAutoUpdate = last;
  // The texture's rows run up, the picture's down.
  renderer.copyTextureToTexture(new Texture(cell), texture, null, place.set(x, height - y - cell.height));
}

/**
 * Sends the advertisements to the GPU a sheet at a time: room for the whole texture first, empty, then each
 * sheet's cell into it. The canvas behind the texture is sent whole only where a new graphics context wants it again.
 */
export function posterUpload(renderer: () => Sender): PosterUpload {
  return {
    begin(texture) {
      texture.source.dataReady = false;
      renderer().initTexture(texture);
    },
    send(texture, cell, x, y, last) {
      send(renderer(), texture, cell, x, y, last);
      texture.source.dataReady = last;
    },
  };
}

/** Sends what is drawn of a platform into the station's atlas (fronts/Fronts.ts), which hangs all the while. */
export const frontUpload =
  (renderer: () => Sender): SendCell =>
  (texture: DataTexture, cell, x, y, last) =>
    send(renderer(), texture, cell, x, y, last);
