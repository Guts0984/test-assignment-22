import { getRandomBytes } from 'expo-crypto';
import { uuidv7 } from '@kitty/shared/ids';

export const newId = (): string => uuidv7(Date.now(), getRandomBytes(16));
