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
  `onclick="funcao()"`. Sem tabelas, imagens, inputs ainda (aparece um aviso).
- **CSS:** seletores de tag, `.classe`, `#id`, compostos, descendente e `>`; cascata por especificidade e `!important`;
  herança; `display` (block/inline/inline-block/none), cores, `font-size`, `font-weight`, `text-align`, `line-height`,
  `width/height` (px, em, %), `margin/padding` (incl. `auto`), `border` uniforme, `box-sizing`.
  O que não é suportado gera aviso (por exemplo `:hover`, `border-radius`, flex/grid).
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
  - Teclado e mouse: `keydown`/`keyup` (`key`, `code`, `repeat`, `shiftKey/ctrlKey/altKey/metaKey`) em `window`/`document` e nos elementos; mouse com `button/buttons`, `clientX/Y`, `offsetX/Y`, `wheel` (`deltaY`), `contextmenu`, `focus`/`blur` da janela.
  - `requestAnimationFrame`/`cancelAnimationFrame` a ~60 Hz com cadência estável (o relógio é `performance.now()`), `window` com `addEventListener`.
  - Exemplos: `npm run jsc -- examples/tarefas` (lista de tarefas com `createElement`, `classList` e `:hover`) e `npm run jsc -- examples/snake` (jogo da cobrinha: teclas, `requestAnimationFrame`, `Uint8Array`; 384 células, 60 fps).
  - Ainda **sem** `<input>`/foco de campos, `flexbox`, rolagem, `fetch`, `localStorage`, nem bibliotecas prontas (React/JSX/módulos).
- **Arrays tipados** (`Int8Array`, `Uint8Array`, `Uint8ClampedArray`, `Int16Array`, `Uint16Array`, `Int32Array`, `Uint32Array`, `Float32Array`, `Float64Array`): construtor com tamanho/array/array tipado/objeto com `length`, `from`/`of`, `BYTES_PER_ELEMENT`, `byteLength`, conversão do tipo em toda escrita (wrap, clamp, arredondamento para float32), `set`, `subarray` (**copia**, não é visão), `slice`/`map`/`filter` que preservam o tipo, `sort` numérico, `fill` e `console.log` no formato do Node. Sem `ArrayBuffer`/`DataView` e sem `instanceof`.
- **Desempenho:** operações com dois números (`+ - * / % & | ^ << >> >>>`, comparações, `++`/`--`, `if`/laços com `<`) e `a[i]` em arrays são expandidas inline (SSE2) sem chamar o runtime; o estilo calculado do DOM é compartilhado entre elementos iguais. Limitações conhecidas: `s += "x"` em laços longos é quadrático (sem ropes) e a conversão de número para texto nem sempre é a representação mais curta.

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
- [ ] `<input>`/foco de campos, rolagem, flexbox, `border-radius`, imagens, tabelas
- [ ] Otimização do código gerado (alocação de registradores) e backend WebAssembly
- [ ] Mais JS: `eval` via interpretador embutido, módulos, TypeScript (tipos como dicas)
