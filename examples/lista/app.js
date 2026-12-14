const catalogo = ["pão", "leite", "café", "ovos", "queijo", "maçã"];
const lista = [];
let proximo = 0;

function render() {
  document.getElementById("itens").textContent = lista.length > 0 ? lista.join(", ") : "(vazia)";
  document.getElementById("total").textContent = `${lista.length} ${lista.length === 1 ? "item" : "itens"}`;
}

function adicionar() {
  lista.push(catalogo[proximo % catalogo.length].toUpperCase());
  proximo++;
  render();
}

function remover() {
  lista.pop();
  render();
}

document.getElementById("add").onclick = adicionar;
document.getElementById("remove").onclick = remover;
