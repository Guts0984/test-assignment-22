// Copies .env.example to .env if .env does not exist yet (cross-platform).
import { constants, copyFileSync } from 'node:fs';

try {
  copyFileSync('.env.example', '.env', constants.COPYFILE_EXCL);
  console.log('.env created from .env.example');
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
  console.log('.env already exists, left unchanged');
}
