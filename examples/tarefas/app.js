const nomes = ["Comprar pão", "Estudar compiladores", "Regar as plantas", "Ligar para a mãe", "Passear com o cachorro"];
let proxima = 0;

const lista = document.querySelector("#lista");
const resumo = document.querySelector("#resumo");

function atualizarResumo() {
  const total = lista.children.length;
  const feitas = document.querySelectorAll("li.feita").length;
  resumo.textContent = total === 0 ? "Nenhuma tarefa" : `${feitas} de ${total} concluídas`;
}

function novaTarefa() {
  const li = document.createElement("li");
  li.textContent = nomes[proxima % nomes.length];
  proxima++;
  li.addEventListener("click", () => {
    li.classList.toggle("feita");
    atualizarResumo();
  });
  lista.appendChild(li);
  atualizarResumo();
}

function limparConcluidas() {
  for (const li of document.querySelectorAll("li.feita")) li.remove();
  atualizarResumo();
}

document.querySelector("#nova").addEventListener("click", novaTarefa);
document.querySelector("#limpar").addEventListener("click", limparConcluidas);

novaTarefa();
novaTarefa();
