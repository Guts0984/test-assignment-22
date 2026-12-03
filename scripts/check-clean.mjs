// Fails if regeneration changed or added files under the given paths.
import { execFileSync } from 'node:child_process';

const paths = process.argv.slice(2);
const status = execFileSync(
  'git',
  ['status', '--porcelain', '--untracked-files=all', '--', ...paths],
  {
    encoding: 'utf8',
  },
);
const dirty = status.split('\n').filter((line) => line && !/^[AM] /.test(line));
if (dirty.length > 0) {
  console.error(`Generated files differ from what is committed or staged:\n${dirty.join('\n')}`);
  process.exit(1);
}
console.log('generated files are up to date');
