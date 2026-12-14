# javascript-compilador

Compilador escrito em TypeScript que transforma **HTML + CSS + JS** em um **app nativo** (`.exe` do Windows),
sem navegador embutido. Tudo (parsers, layout, assembler x86-64, gerador de PE) é TypeScript puro.

## Uso

```
npm run jsc -- examples/contador        # pasta com index.html (+ CSS e JS) -> out/contador.exe
npm run jsc -- examples/fib.js          # só JS -> executável de console
npm run layout -- examples/contador     # depuração: mostra o layout calculado
npm test                                # testes (inclui abrir os .exe, clicar e conferir pixels)
npm run typecheck
```

## Como funciona

```
 index.html ─► parser HTML ─┐
 *.css      ─► parser CSS  ─┼─► cascata + layout (na compilação) ─► display list ─┐
 *.js       ─► parser JS   ─┴─► compilador JS -> x86-64 ──────────────────────────┼─► PE (.exe)
                                                                                   │
                       runtime Win32/GDI em código de máquina (desenho, cliques) ──┘
```

O layout é calculado **na compilação** (larguras de texto pela tabela de métricas da Arial) e o `.exe`
só desenha com coordenadas constantes via GDI, em um bitmap duplo (sem flicker).

### Valores dinâmicos e o runtime

Todo valor do JS do usuário ocupa 64 bits (NaN-boxing): um double comum, ou um padrão de NaN que carrega o tipo
(`boolean`, `undefined`, `null`, `string` + ponteiro). Os operadores viram chamadas ao **runtime**, que está em
`src/runtime/rt.ts` e é escrito em um JS "de sistema" (inteiros crus + intrinsics `ld64`, `st16`, `imp("DLL")`,
`fadd`, `f2i`...) compilado **pelo próprio compilador** junto com o programa. Strings e formatação de números
usam `memcpy`/`wcstod`/`_snwprintf` do `msvcrt.dll`; a memória vem de um alocador linear (`VirtualAlloc`) **sem
coletor de lixo ainda**.

Limitações conhecidas: números não inteiros muito pequenos/grandes são impressos no estilo do C (`1e-05` em vez
de `0.00001`), inteiros acima de 2^63 também; `Math.round(-0.2)` não devolve `-0`.

### O que a página aceita hoje

- **HTML:** elementos comuns, atributos, entidades, `<style>`, `<link rel=stylesheet>`, `<script src>`/inline,
  `onclick="funcao()"`. `<img>` (PNG, ver abaixo). `<input>` (campo de texto e botão, ver abaixo). Sem tabelas ainda (aparece um aviso).
- **CSS:** seletores de tag, `.classe`, `#id`, compostos, descendente e `>`; cascata por especificidade e `!important`;
  herança; `display` (block/inline/inline-block/none), cores, `font-size`, `font-weight`, `text-align`, `line-height`,
  `width/height` (px, em, %), `margin/padding` (incl. `auto`), `border` uniforme, `box-sizing`.
  `overflow: hidden` e `border-radius` só funcionam no modo dinâmico (a página liga o modo sozinha ao ver essas propriedades).
  O que não é suportado gera aviso (por exemplo `:hover`, flex/grid).
- **JS com valores dinâmicos:** números decimais (double IEEE-754), strings (UTF-16), booleanos, `null`,
  `undefined`; variáveis, todos os operadores (aritméticos, comparação, `==`/`===`, lógicos, `??`, bit a bit,
  `typeof`), template literals, `if/while/for`, funções (recursão, qualquer quantidade de parâmetros), `console.log(a, b, ...)`,
  métodos de string (`length`, `charAt`, `indexOf`, `slice`, `toUpperCase`, `trim`, ...), `Math.*`,
  `parseInt`, `parseFloat`, `Number`, `String`, `Boolean`, `isNaN`; **arrays** (`[]`, índices, `push`, `pop`,
  `shift`, `slice`, `indexOf`, `includes`, `join`, `reverse`, `concat`, `length`), **objetos** (`{a: 1}`, `o.x`,
  `o["k"]`, atribuição e `+=`/`++` em membros, `Object.keys/values`, `Array.isArray`), `for...of` e `for...in`.
  `console.log` de arrays/objetos usa o mesmo formato do Node (quebras de linha, colunas, `[Object]`, "more items").
  **Closures e arrow functions** (variáveis capturadas, `let` por iteração, funções aninhadas), `this`, métodos em objetos,
  `new` com funções construtoras e callbacks de array (`map/filter/forEach/reduce/find/some/every/sort`).
  **Classes**: `class`/`extends`, `constructor`, `super(...)`/`super.m()`, métodos estáticos, campos de instância e estáticos,
  `instanceof`, protótipos (`F.prototype.m = ...`) e `console.log` no formato `Ponto { x: 1 }` / `[class A extends B]`.
  Também **getters/setters** (em classes e literais), membros privados (`#x`), `static {}`, `obj.constructor`, `toString()` na conversão para texto.
  **Exceções**: `try/catch/finally`, `throw` (inclusive atravessando funções e callbacks, e `return`/`break`/`continue` dentro de `try`),
  `Error`/`TypeError`/`RangeError`/... e erros customizados com `extends Error`; falhas do runtime (ler propriedade de
  `undefined`, chamar algo que não é função) viram `TypeError` capturáveis com a mesma mensagem do Node. Exceção não capturada
  imprime `Uncaught ...` no stderr e sai com código 1.
  **Desestruturação e spread**: `const [a, , b = 1, ...r] = v`, `const { x, y: z, w = 2, ...resto } = o` (aninhada, em declarações,
  parâmetros, `for...of` e atribuições como `[a, b] = [b, a]`), parâmetros com valor padrão e `...resto`, `[...a, ...b]`,
  `f(...args)`, `new C(...args)`, `super(...args)`, `{ ...o }`, `Math.max(...a)`, `console.log(...a)`, `Object.assign`, `Object.entries`.
  **Assíncrono**: `Promise` (`then/catch/finally`, `resolve/reject/all/allSettled/race/any`), `async/await` (funções, arrows, métodos de
  objeto e de classe, `await` no topo do programa), `setTimeout/setInterval/setImmediate` (+ `clear*`), `queueMicrotask`,
  `process.nextTick`, `Date.now()`, `performance.now()`. Cada chamada `async` roda numa corrotina com pilha própria (troca de contexto
  em assembly); o laço de eventos roda no fim do programa (console) ou dentro do laço de mensagens da janela (`SetTimer`). Promessa
  rejeitada sem tratamento encerra com código 1. `console.log` de promessas segue o formato do Node (`Promise { 5 }`).
  **Memória**: coletor de lixo conservador (mark & sweep, sem mover objetos) com raízes na pilha (inclusive as das corrotinas) e nas
  globais; blocos livres são reaproveitados e vizinhos são unidos. Limite do heap: 8 GB de endereços reservados.
  **Iteração**: `Symbol` (`Symbol.iterator`, `Symbol.asyncIterator`, símbolos como chaves), iteradores e iteráveis próprios,
  geradores (`function*`, `yield`, `yield*`, `next/return/throw`; rodam em corrotinas), chaves calculadas (`{ [k]: v }`, métodos `[expr]()`),
  `for await...of`, `Map/Set/WeakMap/WeakSet` (ordem de inserção; `WeakMap/WeakSet` não são fracos), `Array.from`,
  `Object.fromEntries`, `String.fromCharCode`. **`JSON`** (`stringify` com indentação/`replacer`/`toJSON`, `parse` com `reviver`, erros
  no formato do V8). **`Date`** completa (construtor e `parse` de ISO/formatos comuns, getters/setters locais e UTC, fuso do Windows,
  `toISOString/toString/toUTCString/toLocale*String` para `en-US` e `pt-BR`, aritmética `d2 - d1`). O timer da janela usa precisão de 1 ms
  e pilhas de corrotinas abandonadas são devolvidas ao sistema pelo coletor.
  **Biblioteca padrão** (em JS, `src/compiler/prelude-lib.ts`): textos `split/padStart/padEnd/trimStart/trimEnd/replace/replaceAll/lastIndexOf/at/
  codePointAt/substr/localeCompare`, arrays `splice/unshift/fill/flat/flatMap/findLast/findLastIndex/reduceRight/toSorted/toReversed/with/at`,
  `concat` com vários argumentos, `arr.length = n`, `Array(n)`/`Array.of`, números `toFixed/toPrecision/toExponential/toString(radix)/toLocaleString`
  (arredondamento exato; `en-US`, `pt-BR`, moedas e porcentagem), `Function.prototype.call/apply/bind`, operadores `in` e `delete`,
  `hasOwnProperty`, `Object.create/getPrototypeOf/defineProperty/hasOwn/is/freeze...`, `Number.isInteger/isFinite/...`, `isFinite`, mais funções de
  `Math` (`sign/cbrt/hypot/log2/log10/asin/acos/sinh/...`), `String`/`Number`/`Boolean` como valor (`.map(Number)`) e encadeamento opcional
  (`a?.b`, `a?.[i]`, `f?.()`). Números são impressos como no JS (`1e-7`, `1e+21`, menor representação que ida e volta).
  **Expressões regulares** (em JS, `src/compiler/prelude-regex.ts`): literais `/x/gimsuy` e `new RegExp`, com motor próprio de backtracking:
  alternância, grupos (de captura, sem captura e nomeados), quantificadores gulosos e preguiçosos, `\1`/`\k<nome>`, lookahead e lookbehind, classes,
  `\b`, `\d\w\s`, `\u{...}` e `\p{L}`/`\p{Script=...}` (tabelas aproximadas), flag `u` por pontos de código. `test/exec/lastIndex`, e nos textos
  `match/matchAll/search/replace/replaceAll/split` (com `$1`, `$<nome>`, funções de troca). `matchAll` devolve um array, não um iterador.
  **`arguments`** (um array de verdade marcado para o `console.log`, sem espelhamento com os parâmetros), `fn.length` e funções nomeadas que se chamam
  pelo próprio nome (`const f = function g() { g() }`).
  **Geradores assíncronos** (`async function*`, `async *metodo()`, `yield`/`yield*`/`await` no mesmo corpo, `for await`, `next/return/throw` com fila de pedidos).
  `for...of` e `for await` chamam `iterador.return()` ao sair antes do fim (`break`, `return`, `throw`, `continue` de laço externo), então o `finally` dos geradores roda.
  A desestruturação de iteráveis (`const [a, b] = gerador()`) consome só os elementos necessários e fecha o iterador, então geradores infinitos funcionam.
  **`globalThis`**: objeto comum; `globalThis.x = 1` faz `x` valer 1 em qualquer lugar, `globalThis.Math/JSON/parseInt...` apontam para os embutidos, nomes não declarados lançam `ReferenceError` (leitura e atribuição, como no módulo ES) e `typeof nome` dá `"undefined"`.
  **`structuredClone`**: objetos, arrays, `Date`, `Map`, `Set`, `RegExp`, erros, referências circulares e compartilhadas; funções e símbolos lançam `DataCloneError`; instâncias de classe viram objetos simples.
  **`Proxy`** (traps `get/set/has/deleteProperty/ownKeys/getOwnPropertyDescriptor/getPrototypeOf`; alvo objeto ou array, não função) e **`Reflect`** (`get/set/has/deleteProperty/ownKeys/getPrototypeOf/setPrototypeOf/defineProperty/getOwnPropertyDescriptor/apply/construct`).
  **`Intl`** simplificado: `NumberFormat`, `DateTimeFormat`, `Collator`, `PluralRules` e `ListFormat` (en, pt, de, es, it, fr) em cima de `toLocaleString`/`localeCompare`.
  `Math` e `console` também funcionam como valores (`[1, 4].map(Math.sqrt)`, `const c = console`); `console.info/debug` vão para stdout e `console.error/warn/trace` para stderr.
  Ainda **sem** buracos de array (`new Array(3)` vira `[ undefined, undefined, undefined ]`), `Proxy` de funções (`apply`/`construct`),
  `Object.keys(globalThis)` listando os embutidos, `enumerable: false` em `defineProperty`, `Intl.RelativeTimeFormat`/`Segmenter` e locales fora dos listados.
  As últimas casas de `Math.log2/acos/atanh...` podem diferir do V8 (usam fórmulas, não a fdlibm).
  **Controle de fluxo**: `switch` (com fallthrough, `default` em qualquer posição), `do...while` e rótulos (`break rotulo`, `continue rotulo`, blocos rotulados), inclusive atravessando `try/finally`.
  **Módulos** (`src/compiler/modules.ts`): `import`/`export` (nomeados, `default`, `as`, `export { x } from`, `export *`, `export * as ns`, `import * as ns`),
  com ligação viva (`export let n` mudando vale para quem importou), ordem de execução por dependência (cada módulo roda uma vez; ciclos funcionam) e
  caminhos relativos (`./x.js`, `./x`, `./pasta`). A ligação acontece **na compilação**: os módulos viram um programa só e os nomes de topo continuam globais;
  só quando dois módulos declaram o mesmo nome o binding ganha um sufixo (`x$3`), preservando `fn.name`/`Classe.name`. `npm run jsc -- app.js` segue os imports,
  e numa página vale `<script type="module" src="app.js">` (ou inline). `import dados from "./dados.json"` (com ou sem `with { type: "json" }`) embute o JSON no `.exe`.
  Ainda **sem** `import()` dinâmico, `import.meta` e pacotes (`import x from "pacote"`).
- **DOM mínimo:**
  - `document.getElementById("id").textContent = <qualquer expressão>`
  - `document.getElementById("id").onclick = funcao` / `.addEventListener("click", funcao)`
  - `document.title = <qualquer expressão>`
- **DOM dinâmico** (liga sozinho quando o JS usa `querySelector`, `createElement`, `innerHTML`, `classList`, `style`, etc.):
  o HTML, o CSS e o layout passam a rodar **dentro do .exe** (um mini navegador escrito em JS e compilado junto, em `src/compiler/prelude-dom.ts`, `prelude-css.ts` e `prelude-layout.ts`).
  - Árvore: `createElement/createTextNode/createDocumentFragment`, `appendChild/insertBefore/removeChild/replaceChild`, `append/prepend/before/after/remove/replaceWith`, `cloneNode`, `children/childNodes/parentNode/*Sibling/*ElementChild`, `textContent`, `innerHTML/outerHTML/insertAdjacentHTML` (parser de HTML completo no .exe).
  - Atributos e estilo: `getAttribute/setAttribute/removeAttribute/toggleAttribute`, `id/className/hidden/title`, `classList`, `dataset`, `element.style.propriedade = ...`, `getComputedStyle` e `getBoundingClientRect/offsetWidth` (forçam o layout).
  - Seletores: `querySelector(All)`, `matches`, `closest`, `getElementById/ByTagName/ByClassName` com tag, `#id`, `.classe`, `[attr op valor]`, `:first-child/:last-child/:nth-child/:not/:hover`, combinadores ` `, `>`, `+`, `~`.
  - Eventos: `addEventListener` (com `once`), `removeEventListener`, `onclick = ...`, atributos `onclick="..."`, `dispatchEvent`, bolha, `stopPropagation`/`preventDefault`; do mouse: `click`, `mousedown`, `mouseup`, `mousemove`, `mouseover/out`; `DOMContentLoaded`/`load`.
  - A janela se redimensiona e repinta sozinha quando o DOM muda; `setTimeout` e promessas podem mexer no DOM.
  - `overflow: hidden|clip` (e `overflow-x`/`overflow-y`) recorta o desenho e o mouse na borda interna da caixa, inclusive recortes aninhados. Só o CSS já basta para ligar o modo dinâmico. `auto`/`scroll` ainda não rolam e ficam visíveis. A lista de desenho do runtime ganhou os itens de recorte (`SaveDC` + `IntersectClipRect` / `RestoreDC`), base para imagens e `canvas`.
  - `<img>` com PNG: o compilador lê o arquivo (ou um `data:image/png;base64,...`), decodifica (todos os tipos de cor, 1 a 16 bits, `tRNS`, os cinco filtros; sem PNG entrelaçado) e embute os pixels no `.exe`. Qualquer literal `"...png"` do JS que exista no disco também entra, então `img.src = "bola.png"` e `createElement("img")` funcionam. O tamanho segue o CSS `width/height`, depois os atributos, depois o tamanho natural (um lado só mantém a proporção); `naturalWidth`/`naturalHeight` existem. No runtime cada imagem vira um bitmap de 32 bits e é desenhada com `AlphaBlend`, que cuida de escala, transparência e do recorte de `overflow: hidden`. A imagem inline fica centrada na linha, como o `inline-block` (não segue a linha de base do texto), e não é recortada pelo `border-radius`. Só PNG por enquanto, e cada pixel vai como texto no código, então prefira imagens pequenas (um PNG de 256x256 pesa cerca de 800 KB no `.exe`).
  - `<canvas>` com **WebGL 1** na GPU: `canvas.getContext("webgl")` devolve um contexto cujas chamadas viram chamadas ao OpenGL do Windows (`opengl32.dll`, resolvidas por `GetProcAddress`/`wglGetProcAddress` e chamadas por ponteiro com o novo `impp` do JS de sistema). Cada canvas tem um FBO; antes de pintar a janela os pixels vão para um bitmap de 32 bits que a página desenha como uma imagem (por isso o HTML/CSS pode ficar por cima do jogo e o `overflow: hidden` vale). Já funcionam: shaders (o GLSL ES é traduzido para GLSL 1.20, `precision` e `lowp/mediump/highp` somem), programas, buffers (`Float32Array`, `Uint16Array`...), atributos (inclusive intercalados), uniforms (`uniform1f..4f`, `1i..4i`, vetores e `uniformMatrix2/3/4fv`), texturas (de arrays ou de um `<img>` com PNG embutido, com `UNPACK_FLIP_Y_WEBGL`), framebuffers e renderbuffers, estado (`enable`, `blendFunc`, `depthFunc`, `scissor`, `cullFace`, stencil...), `clear`, `drawArrays`/`drawElements`, `getError`, `getParameter`. Limites atuais: sem `lineWidth`, `depthRange`, `polygonOffset` e `blendColor` (o runtime ainda não passa floats por argumento), sem `readPixels`, sem extensões (`getExtension` devolve `null`), sem WebGL 2, `UNPACK_PREMULTIPLY_ALPHA_WEBGL` ignorado, vários contextos dividem o mesmo contexto OpenGL (programas, buffers e texturas são compartilhados) e o canvas só aceita `<img>` como fonte de textura. Os testes de GPU rodam numa placa real; use `SKIP_GPU_TESTS=1` para pulá-los numa máquina sem GPU.
  - `border-radius` (e os quatro `border-*-radius`): raio por canto, `%`, elíptico com `/`, e os raios são reduzidos para caber na caixa como no CSS. Vale para fundo e borda (a borda vira um anel que segue a curva) e para caixas inline-block. As bordas da curva não têm suavização (cada linha vira faixas de `FillRect`, sem antialias). O recorte de `overflow: hidden` continua retangular, então um filho não é cortado pela curva do pai.
  - Teclado e mouse: `keydown`/`keyup` (`key`, `code`, `repeat`, `shiftKey/ctrlKey/altKey/metaKey`) em `window`/`document` e nos elementos; mouse com `button/buttons`, `clientX/Y`, `offsetX/Y`, `wheel` (`deltaY`), `contextmenu`, `focus`/`blur` da janela.
  - `requestAnimationFrame`/`cancelAnimationFrame` a ~60 Hz com cadência estável (o relógio é `performance.now()`), `window` com `addEventListener`.
  - **Áudio**: `new Audio("tiro.wav")` com `play()`, `pause()`, `currentTime`, `duration`, `volume`, `muted`, `loop`, `paused`, `ended`, `cloneNode()` e os eventos `play`/`pause`/`ended` (`addEventListener` ou `onended`). O compilador lê o WAV (PCM de 8, 16, 24 e 32 bits, float de 32 e 64 bits, mono ou estéreo; mais de 2 canais usam só os dois primeiros), reamostra para 44100 Hz e embute as amostras no `.exe` (cada literal `"...wav"` do JS que exista no disco, ou `data:audio/wav;base64`). No runtime um mixer de até 32 vozes soma tudo e alimenta o `waveOut` do Windows (`winmm.dll`): seis buffers de 512 quadros (~70 ms de fila), preenchidos por um `setInterval` de 10 ms que só existe enquanto algo toca; várias instâncias tocam ao mesmo tempo. Limites: só WAV (sem MP3/OGG), sem `playbackRate`, sem Web Audio (`AudioContext`), sem `<audio>` no HTML, e cada amostra vai como texto no código (1 s de áudio mono pesa cerca de 90 KB no `.exe`, o dobro no estéreo), então prefira efeitos curtos e músicas em loop curtas. Sem dispositivo de áudio, `play()` não faz nada e não dá erro.
  - Exemplos: `npm run jsc -- examples/tarefas` (lista de tarefas com `createElement`, `classList` e `:hover`) e `npm run jsc -- examples/snake` (jogo da cobrinha: teclas, `requestAnimationFrame`, `Uint8Array`; 384 células, 60 fps) e `npm run jsc -- examples/nave` (jogo WebGL: atlas de sprites PNG, dois programas de shader, HUD em HTML por cima; `A` piloto automático, `B` teste de carga, `M` liga/desliga o som; efeitos e música em loop gerados por `gerar-sons.ts`; 60 fps com ~1000 sprites e áudio na RX 7600).
  - **`<input>`**: tipos `text` (padrão), `password` (bolinhas), `number` (só aceita `0-9 + - . e E`), `email`/`search`/`url`/`tel`, `button`/`submit`/`reset` e `hidden`. Tem foco (`focus()`, `blur()`, `autofocus`, `document.activeElement`, Tab/Shift+Tab, clique), cursor piscante, seleção (teclado e arrastando o mouse), `value`, `defaultValue`, `placeholder`, `maxlength`, `size`, `readonly`, `disabled`, `selectionStart/End`, `setSelectionRange()`, `select()` e os eventos `focus`/`blur`/`focusin`/`focusout`/`keydown`/`keypress`/`input` (com `data` e `inputType`)/`change` (ao sair do campo ou Enter) e `submit` do `<form>`. Edição: setas, Home/End, Ctrl+setas (por palavra), Backspace/Delete (também com Ctrl), Ctrl+A, Shift para selecionar; o texto longo rola para manter o cursor visível. A largura do texto vem do GDI (`GetTextExtentPoint32W`), então o clique cai no caractere certo; o texto digitado chega por `WM_CHAR` (acentos e Unicode funcionam). O contorno de foco azul some com `outline: none`. Limites: sem `<textarea>`, `checkbox`, `radio`, `range`, `file`; sem área de transferência (Ctrl+C/V/X), sem duplo clique para escolher palavra, sem desfazer e sem IME.
  - Ainda **sem** `<textarea>`, `flexbox`, rolagem, `fetch`, `localStorage`, nem bibliotecas prontas (React/JSX).
- **Arrays tipados** (`Int8Array`, `Uint8Array`, `Uint8ClampedArray`, `Int16Array`, `Uint16Array`, `Int32Array`, `Uint32Array`, `Float32Array`, `Float64Array`): construtor com tamanho/array/array tipado/objeto com `length`, `from`/`of`, `BYTES_PER_ELEMENT`, `byteLength`, conversão do tipo em toda escrita (wrap, clamp, arredondamento para float32), `set`, `subarray` (**copia**, não é visão), `slice`/`map`/`filter` que preservam o tipo, `sort` numérico, `fill` e `console.log` no formato do Node. Sem `ArrayBuffer`/`DataView` e sem `instanceof`.
- **Desempenho:** operações com dois números (`+ - * / % & | ^ << >> >>>`, comparações, `++`/`--`, `if`/laços com `<`, `&&`/`||`/`!` em condições) e `a[i]` em arrays são expandidas inline (SSE2) sem chamar o runtime, e laços `while`/`for` são invertidos (um salto por volta). Variáveis locais e parâmetros ficam em registradores callee-saved (`rbx rsi rdi r12-r15`) quando a função não usa `try`/geradores; o coletor, `try/catch` e as corrotinas salvam e restauram esses registradores. `o.nome` (leitura, escrita, `o.nome++` e `o.metodo()`, inclusive método do protótipo) usa cache inline por ponto de uso; `Math.floor/ceil/trunc/sqrt/abs` viram uma instrução SSE; escrita em arrays tipados (`Float32Array`, `Uint8Array`, ...) é convertida inline; objetos com 16+ propriedades ganham um índice de hash (objeto como dicionário deixa de ser linear); o estilo calculado do DOM é compartilhado entre elementos iguais. A pasta `bench/` tem os benchmarks (`bench.js`, `game.js`, ...), que rodam no Node e no `.exe` e imprimem tempos comparáveis: por exemplo objetos/métodos 2M 1173 ms → 298 ms, partículas 609 → 35 ms, `Float32Array` 2M 64 → 18 ms, objeto como mapa (200k) 3374 → 9 ms, classes com herança 162 → 42 ms. Limitações conhecidas: `s += "x"` em laços longos é quadrático (sem ropes) e a conversão de número para texto nem sempre é a representação mais curta.

## Roadmap

- [x] Lexer e parser de JS (`src/js`)
- [x] `.exe` nativo só com TypeScript: assembler x86-64 + gerador de PE (`src/native`)
- [x] Compilador JS (inteiros, funções, laços, recursão) para x86-64 (`src/compiler`)
- [x] Parser de HTML e CSS, cascata, layout de blocos e texto (`src/html`, `src/css`, `src/layout`)
- [x] Janela nativa desenhada a partir do HTML/CSS, cliques e `textContent` (`src/compiler/page-runtime.ts`)
- [x] Valores dinâmicos: números decimais, strings, booleanos, `null`/`undefined`, `Math`, template literals
- [x] Arrays, objetos, `for...of`/`for...in` e `console.log` no formato do Node
- [x] Closures, arrow functions, `this`, métodos em objetos, `new` e callbacks de array
- [x] `class` com herança, `super`, estáticos, campos e `instanceof`
- [x] `try/catch/finally`, `throw` e classes `Error`
- [x] Desestruturação, spread, parâmetros padrão/resto
- [x] Promises, `async/await`, timers e laço de eventos (console e janela)
- [x] Coletor de lixo (mark & sweep conservador)
- [x] `Map`/`Set`/`Symbol`, geradores e iteradores, `for await`, `JSON`, `Date`
- [x] `switch`, `do...while`, rótulos
- [x] `Function.prototype.call/apply/bind`, métodos de texto/array/número, `in`/`delete`, `?.`
- [x] Expressões regulares (`/re/flags`, `RegExp`, `match/matchAll/search/replace/split`)
- [x] `arguments`, `fn.length`
- [x] Geradores assíncronos (`async function*`)
- [x] `globalThis`, `structuredClone`, `Proxy`/`Reflect`, `Intl` simplificado
- [x] DOM de verdade (`querySelector`, `createElement`, `innerHTML`) com re-layout em tempo de execução
- [x] Teclado, mouse completo, `requestAnimationFrame` e arrays tipados (base para jogos e apps)
- [x] `overflow: hidden` (recorte) e `border-radius`
- [x] `<img>` com PNG (`AlphaBlend`)
- [x] `<canvas>` com WebGL 1 (OpenGL do Windows, GPU)
- [ ] WebGL: `readPixels`, floats por argumento (`lineWidth`, `blendColor`...), extensões comuns (`OES_vertex_array_object`, `ANGLE_instanced_arrays`), medir desempenho de um loop de jogo
- [x] Áudio (`new Audio` com WAV, mixer sobre o `waveOut`)
- [ ] Canvas 2D (`getContext("2d")`), Web Audio, MP3/OGG
- [x] `<input>` de texto/botão com foco, cursor, seleção e eventos
- [ ] `<textarea>`, checkbox/radio, área de transferência, rolagem, flexbox, tabelas
- [x] Otimização do código gerado: alocação de registradores, cache inline de propriedades, laços invertidos, índice de hash em objetos grandes
- [ ] Mais otimização: números em registradores xmm (hoje cada operação passa GPR↔xmm), ropes para `s += "x"`, `Math.round/min/max` inline
- [ ] Backend WebAssembly (exigiria um segundo gerador de código para o JS do usuário e para o runtime)
- [x] Módulos `import`/`export` (ligados na compilação; arquivos `.js` e `<script type="module">`)
- [ ] Mais JS: `eval` via interpretador embutido, `import()` dinâmico, TypeScript (tipos como dicas)

## Licença

[Apache License 2.0](LICENSE). O compilador é livre para usar, modificar e distribuir, inclusive em projetos comerciais; os programas que você compila com ele são seus e podem ter a licença que você quiser. Como cada .exe carrega partes do runtime deste projeto, quem distribuir o executável deve manter o aviso de copyright e uma cópia da licença (arquivos LICENSE e NOTICE), como pede a Apache-2.0.
