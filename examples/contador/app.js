let count = 0;

function render() {
  document.getElementById("out").textContent = "Contador: " + count;
}

function incrementar() {
  count++;
  render();
}

function zerar() {
  count = 0;
  render();
}

document.getElementById("inc").onclick = incrementar;
document.getElementById("reset").addEventListener("click", zerar);
