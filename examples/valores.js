// Valores dinâmicos: decimais, strings, coerções e Math rodando como código de máquina.
function celsiusParaFahrenheit(c) {
  return c * 9 / 5 + 32;
}

function titulo(texto) {
  return texto.trim().slice(0, 1).toUpperCase() + texto.trim().slice(1).toLowerCase();
}

console.log("0.1 + 0.2 =", 0.1 + 0.2);
console.log(`36.6 °C = ${celsiusParaFahrenheit(36.6)} °F`);
console.log(titulo("  olá, MUNDO nativo  "));
console.log("5" * "4", "5" + 4, typeof null, typeof "x", 7 / 2);
console.log("raiz de 2 =", Math.sqrt(2), "| pi =", Math.PI);
console.log(parseInt("42px") + parseFloat("0.5"));
