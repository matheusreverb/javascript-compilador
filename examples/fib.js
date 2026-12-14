function fib(n) {
  if (n < 2) return n;
  return fib(n - 1) + fib(n - 2);
}

console.log("Fibonacci nativo, compilado de JavaScript:");
for (let i = 0; i <= 10; i++) {
  console.log(fib(i));
}
console.log(fib(35));
