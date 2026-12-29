import { Texture, Vector2, type WebGLRenderer } from 'three';
import type { PosterUpload } from './Posters';

/**
 * Sends the advertisements to the GPU a sheet at a time: room for the whole texture first, empty, then each
 * sheet's cell into it. The canvas behind the texture is sent whole only where a new graphics context wants it again.
 */
export function posterUpload(renderer: () => Pick<WebGLRenderer, 'initTexture' | 'copyTextureToTexture'>): PosterUpload {
  const at = new Vector2();
  return {
    begin(texture) {
      texture.source.dataReady = false;
      renderer().initTexture(texture);
    },
    send(texture, cell, x, y, last) {
      const { height } = texture.image as { height: number };
      // The smaller levels once, after the last sheet.
      texture.mipmapsAutoUpdate = last;
      // The texture's rows run up, the canvas's down.
      renderer().copyTextureToTexture(new Texture(cell), texture, null, at.set(x, height - y - cell.height));
      texture.source.dataReady = last;
    },
  };
}
