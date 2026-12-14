import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // os testes de janela procuram a janela "JsNativeWnd" no desktop: arquivos em paralelo se atrapalhariam
    fileParallelism: false,
  },
});
