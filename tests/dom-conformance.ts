/**
 * Roteiro de conformidade do DOM dinâmico: roda no Node (com o mini navegador) e dentro de um .exe nativo.
 * Cada `ok(nome, condição)` vale o que um navegador de verdade devolveria; o resultado vai para o título.
 */
export const CONFORMANCE_HTML = `<!DOCTYPE html>
<html><head><title>Conf</title>
<style>
  .a { color: #ff0000; font-size: 20px }
  div > p.b + p { background: #00ff00 }
  #raiz { padding: 10px }
</style></head>
<body style="margin:0">
<div id="raiz" class="c1 c2" data-x-y="7"><p class="b">um</p><p>dois</p><span>tres</span><!-- nota --></div>
<ul id="ul"><li>a</li><li>b</li><li>c</li></ul>
<script>/* roteiro */</script>
</body></html>`;

export const CONFORMANCE_SCRIPT = String.raw`
const falhas = [];
function ok(nome, cond) { if (!cond) falhas.push(nome); }
function lanca(f) { try { f(); return null; } catch (e) { return e; } }

const raiz = document.getElementById("raiz");
ok("id", raiz.id === "raiz" && raiz.tagName === "DIV" && raiz.nodeType === 1);
ok("className", raiz.className === "c1 c2");
ok("classList.contains", raiz.classList.contains("c2") && !raiz.classList.contains("zz"));
raiz.classList.add("c3", "c4");
raiz.classList.remove("c1");
ok("classList.add/remove", raiz.className === "c2 c3 c4");
ok("classList.toggle", raiz.classList.toggle("c3") === false && raiz.classList.toggle("c9") === true && raiz.className === "c2 c4 c9");
ok("classList.length", raiz.classList.length === 3);
ok("dataset", raiz.dataset.xY === "7");
raiz.dataset.novo = "n";
ok("dataset set", raiz.getAttribute("data-novo") === "n");
ok("children", raiz.children.length === 3 && raiz.childNodes.length === 4);
ok("firstElementChild", raiz.firstElementChild.textContent === "um" && raiz.lastElementChild.tagName === "SPAN");
ok("sibling", raiz.firstElementChild.nextElementSibling.textContent === "dois" && raiz.nextElementSibling.id === "ul");
ok("textContent", raiz.textContent === "umdoistres");
ok("closest", raiz.querySelector("span").closest("#raiz") === raiz && raiz.closest("p") === null);
ok("matches", raiz.firstElementChild.matches("div > p.b") && !raiz.firstElementChild.matches("span"));
ok("qsa", document.querySelectorAll("li").length === 3 && document.querySelectorAll("div > p, li").length === 5);
ok("qs seletores", document.querySelector("ul li:last-child").textContent === "c" && document.querySelector("li:nth-child(2)").textContent === "b");
ok("qs atributo", document.querySelector("[data-x-y]") === raiz && document.querySelector('div[id="raiz"]') === raiz && document.querySelector("[id^=ra]") === raiz);
ok("qs not", document.querySelectorAll("li:not(:first-child)").length === 2);
ok("qs irmao", document.querySelector("p.b + p").textContent === "dois" && document.querySelector("p.b ~ span").textContent === "tres");
ok("qs invalido", lanca(() => document.querySelector("li[")) !== null);
ok("getElementsBy", document.getElementsByTagName("li").length === 3 && document.getElementsByClassName("b").length === 1);

// atributos e estilo
raiz.setAttribute("title", "ola");
ok("attr", raiz.getAttribute("title") === "ola" && raiz.hasAttribute("title") && raiz.getAttribute("nada") === null);
raiz.removeAttribute("title");
ok("removeAttribute", !raiz.hasAttribute("title"));
raiz.style.backgroundColor = "red";
raiz.style.marginTop = "4px";
ok("style", raiz.style.backgroundColor === "red" && raiz.getAttribute("style") === "background-color: red; margin-top: 4px;");
raiz.style.backgroundColor = "";
ok("style limpa", raiz.style.backgroundColor === "" && raiz.getAttribute("style") === "margin-top: 4px;");
raiz.hidden = true;
ok("hidden", raiz.hasAttribute("hidden") && raiz.hidden === true);
raiz.hidden = false;

// criar e mover
const ul = document.getElementById("ul");
const li = document.createElement("li");
li.textContent = "novo";
ul.insertBefore(li, ul.firstElementChild);
ok("insertBefore", ul.firstElementChild === li && ul.children.length === 4);
ul.appendChild(li);
ok("appendChild move", ul.lastElementChild === li && ul.children.length === 4);
const outro = document.createElement("li");
outro.textContent = "outro";
ul.replaceChild(outro, li);
ok("replaceChild", li.parentNode === null && ul.lastElementChild === outro);
outro.remove();
ok("remove", ul.children.length === 3 && outro.parentNode === null);
ul.append("txt", document.createElement("li"));
ok("append", ul.childNodes.length === 5 && ul.childNodes[3].nodeType === 3);
ul.prepend(document.createElement("hr"));
ok("prepend", ul.firstChild.tagName === "HR");
ul.firstChild.remove();
ul.childNodes[3].remove();
ul.lastElementChild.remove();
ul.firstElementChild.before(document.createElement("b"));
ul.firstElementChild.after(document.createElement("i"));
ok("before/after", ul.children[0].tagName === "B" && ul.children[1].tagName === "I" && ul.children[2].textContent === "a");
ul.children[0].replaceWith(document.createElement("u"));
ok("replaceWith", ul.children[0].tagName === "U");
ul.children[0].remove();
ul.children[0].remove();
ok("volta ao inicio", ul.children.length === 3);
ok("removeChild erro", lanca(() => ul.removeChild(raiz)) !== null);

// innerHTML / serializacao
ul.innerHTML = "<li class='x'>um &amp; <b>dois</b></li><li>tres</li><br>";
ok("innerHTML", ul.children.length === 3 && ul.firstElementChild.textContent === "um & dois");
ok("innerHTML get", ul.innerHTML === '<li class="x">um &amp; <b>dois</b></li><li>tres</li><br>');
ok("outerHTML", ul.firstElementChild.outerHTML === '<li class="x">um &amp; <b>dois</b></li>');
ul.firstElementChild.textContent = "<b>puro</b>";
ok("textContent escapa", ul.firstElementChild.innerHTML === "&lt;b&gt;puro&lt;/b&gt;" && ul.firstElementChild.children.length === 0);
ul.insertAdjacentHTML("beforeend", "<li>fim</li>");
ok("insertAdjacentHTML", ul.lastElementChild.textContent === "fim");
const clone = ul.cloneNode(true);
ok("cloneNode", clone !== ul && clone.children.length === ul.children.length && clone.parentNode === null && clone.firstElementChild !== ul.firstElementChild);
const frag = document.createDocumentFragment();
frag.appendChild(document.createElement("p"));
frag.appendChild(document.createElement("p"));
document.body.appendChild(frag);
ok("fragment", frag.childNodes.length === 0 && document.getElementsByTagName("p").length === 4);
ok("body/head", document.body.tagName === "BODY" && document.head.tagName === "HEAD" && document.documentElement.tagName === "HTML");

// eventos
const reg = [];
const alvo = document.createElement("button");
const pai = document.createElement("div");
pai.appendChild(alvo);
document.body.appendChild(pai);
pai.addEventListener("click", (e) => reg.push("pai:" + e.target.tagName + ":" + e.currentTarget.tagName));
alvo.addEventListener("click", (e) => { reg.push("alvo"); });
alvo.addEventListener("click", () => reg.push("alvo2"), { once: true });
alvo.click();
alvo.click();
ok("click bolha", reg.join(",") === "alvo,alvo2,pai:BUTTON:DIV,alvo,pai:BUTTON:DIV");
const parar = document.createElement("span");
pai.appendChild(parar);
parar.addEventListener("click", (e) => { e.stopPropagation(); reg.push("parou"); });
reg.length = 0;
parar.click();
ok("stopPropagation", reg.join(",") === "parou");
reg.length = 0;
alvo.onclick = () => reg.push("onclick");
alvo.click();
ok("onclick propriedade", reg[0] === "alvo" && reg.indexOf("onclick") > 0);
const custom = new Event("meu");
pai.addEventListener("meu", (e) => reg.push("custom:" + e.type));
reg.length = 0;
pai.dispatchEvent(custom);
ok("dispatchEvent", reg.join(",") === "custom:meu");
const rm = () => reg.push("rm");
pai.addEventListener("tt", rm);
pai.removeEventListener("tt", rm);
reg.length = 0;
pai.dispatchEvent(new Event("tt"));
ok("removeEventListener", reg.length === 0);
const errosAntes = reg.length;
alvo.addEventListener("click", () => { throw new Error("falha no handler"); });
ok("erro em handler nao derruba", lanca(() => alvo.click()) === null);

// estilo calculado e geometria (forca o layout)
const cs = window.getComputedStyle(document.querySelector("p.b"));
ok("getComputedStyle", cs.color === "rgb(0, 0, 0)" && cs.display === "block");
const r = raiz.getBoundingClientRect();
ok("getBoundingClientRect", r.width === 480 && r.height > 20 && r.top >= 0);
ok("offsetWidth", raiz.offsetWidth === 480);

document.title = falhas.length === 0 ? "TODOS OK" : "FALHAS: " + falhas.join(", ");
`;
