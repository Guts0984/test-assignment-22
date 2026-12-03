// findBy*/waitFor poll for up to 5 s: the default 1 s is too short when the whole
// workspace runs its suites in parallel.
import { configure } from '@testing-library/react-native';

configure({ asyncUtilTimeout: 5_000 });
