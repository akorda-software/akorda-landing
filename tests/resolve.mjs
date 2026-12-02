// The application uses Vite's extensionless relative TypeScript imports
// (`./x` → `./x.ts`, and `./dir` → `./dir/index.ts`).
import { registerHooks } from 'node:module';
registerHooks({ resolve(specifier, context, next) {
  try {
    return next(specifier, context);
  } catch (error) {
    if (!specifier.startsWith('.')) throw error;
    if (error.code === 'ERR_MODULE_NOT_FOUND') return next(specifier + '.ts', context);
    if (error.code === 'ERR_UNSUPPORTED_DIR_IMPORT') return next(specifier + '/index.ts', context);
    throw error;
  }
} });
