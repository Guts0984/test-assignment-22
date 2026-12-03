import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { File } from 'expo-file-system';
import { compressToLimit } from '../lib/compress';

const discard = async (uri: string): Promise<void> => {
  const file = new File(uri);
  if (file.exists) file.delete();
};

/** Returns a compressed JPEG in the cache, or undefined if the person cancelled. */
export const pickReceipt = async (source: 'camera' | 'library'): Promise<string | undefined> => {
  const options: ImagePicker.ImagePickerOptions = {
    mediaTypes: ['images'],
    quality: 1,
    exif: false,
  };
  if (source === 'camera' && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
    return undefined;
  }
  const result = await (source === 'camera'
    ? ImagePicker.launchCameraAsync(options)
    : ImagePicker.launchImageLibraryAsync(options));
  const asset = result.assets?.[0];
  if (result.canceled || !asset) return undefined;
  try {
    const done = await compressToLimit({
      discard,
      encode: async ({ width, quality }) => {
        const context = ImageManipulator.manipulate(asset.uri);
        // Resize the longer edge only, and never enlarge.
        const landscape = asset.width >= asset.height;
        const edge = Math.min(width, landscape ? asset.width : asset.height);
        context.resize(landscape ? { width: edge } : { height: edge });
        const image = await context.renderAsync();
        const saved = await image.saveAsync({ compress: quality, format: SaveFormat.JPEG });
        return { uri: saved.uri, size: new File(saved.uri).size ?? Number.MAX_SAFE_INTEGER };
      },
    });
    return done?.uri;
  } finally {
    // The picker's own copy of the original must not stay behind.
    await discard(asset.uri);
  }
};
