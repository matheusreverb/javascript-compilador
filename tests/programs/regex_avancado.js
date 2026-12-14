// sticky / lastIndex / flags
const y = /foo/y;
y.lastIndex = 3;
console.log(y.test("barfoo"), y.lastIndex, y.test("barfoo"), y.lastIndex);
const gi = /a/gi;
console.log(gi.flags, gi.global, gi.ignoreCase, gi.multiline, gi.sticky, gi.unicode, gi.dotAll, gi.source);
console.log(new RegExp("a+", "g").toString(), new RegExp(/x/g).flags, new RegExp(/x/g, "i").flags);
// unicode
console.log(/^.$/u.test("😀"), /^.$/.test("😀"), /\u{1F600}/u.test("😀"), "😀a".match(/./gu).length);
console.log(/\p{L}+/u.exec("123 héllo wörld")[0], /\p{Lu}/u.exec("abcDef")[0], /\p{Script=Greek}+/u.exec("abc αβγ")[0]);
console.log("a😀b".split(/(?:)/u));
// replace com funcao e grupos nomeados
console.log("2024-06-09".replace(/(?<y>\d+)-(?<m>\d+)-(?<d>\d+)/, "$<d>.$<m>.$<y>"));
console.log("john smith".replace(/(\w)(\w*)/g, (all, a, b) => a.toUpperCase() + b));
console.log("x=1,y=2".replace(/(?<k>\w)=(?<v>\d)/g, (...a) => a[a.length - 1].k + ":" + a[a.length - 1].v));
console.log("abc".replace(/b/, "[$&|$`|$'|$$]"));
console.log("aaa".replace(/a/g, "$0"), "aaa".replace(/(a)/g, "$11"));
// split
console.log("a1b2c3".split(/\d/), "a1b2c3".split(/\d/, 2), "abc".split(/(?:)/), "".split(/x/), "".split(/(?:)/));
console.log("2021-01-02T03:04".split(/[-T:]/).map(Number));
console.log("a  b".split(/ /), "test".split(/(t)/));
// guloso x preguicoso
console.log("<a><b>".match(/<.+>/)[0], "<a><b>".match(/<.+?>/)[0], "aaa".match(/a{2}/)[0], "aaaa".match(/a{2,}?/)[0]);
// backtracking
console.log(/^(a+)+$/.test("aaaaaaaaaaaaaaaaaaaab") === false);
console.log(/(a|ab)(c|bcd)(d*)/.exec("abcd"));
console.log(/(z)((a+)?(b+)?(c))*/.exec("zaacbbbcac"));
console.log(/(?:(a)|b)*/.exec("ab"));
// classes
console.log("a-b c_d".match(/[\w-]+/g), "x\ty".match(/\s/) !== null, "AbC".match(/[a-z]/gi));
console.log(/[\d-x]/.test("-"), /[\]]/.test("]"), /[^]/.test("\n"), /[\b]/.test("\b"));
console.log("tel: 555-1234".match(/\d{3}-\d{4}/)[0], "a.b".split(/\./));
// ancoras
console.log("l1\nl2\nl3".match(/^l\d$/gm), "l1\nl2".match(/^l\d$/g), "a\n".match(/a$/)?.index);
// lastIndex com global em loop
const wordRe = /\b(\w)(\w*)\b/g;
let mm;
const found = [];
while ((mm = wordRe.exec("the quick brown fox")) !== null) found.push(mm[1] + mm.index);
console.log(found.join(","));
// matchAll com indices
for (const mt of "a1b22c333".matchAll(/\d+/g)) console.log(mt[0], mt.index);
console.log(Array.from("x1y2".matchAll(/(?<l>[a-z])(?<n>\d)/g), (z) => z.groups.l + z.groups.n));
// regex em template/concat e comparacao
const r1 = /a/;
console.log(`${r1}`, "" + /b\/c/, typeof r1, r1 instanceof RegExp, [/x/g, /y/i]);
console.log({ re: /ab+c/gi });
// validacao tipica
const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
console.log(["a@b.co", "bad@", "x y@z.com"].map((s) => email.test(s)));
const ip = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
console.log(ip.exec("192.168.0.1").slice(1).map(Number));
console.log("CamelCaseString".replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase());
console.log("  trim me  ".replace(/^\s+|\s+$/g, ""), "a  b   c".replace(/\s+/g, " "));
console.log("1234567.891".replace(/\B(?=(\d{3})+(?!\d))/g, ","));
console.log("x".repeat(30).replace(/x/g, "ab").length, "abc".match(/(?<n>z)?/).groups.n);
try { "a".replaceAll(/a/, "b"); } catch (e) { console.log(e.name, e.message); }
try { "a".matchAll(/a/); } catch (e) { console.log(e.name, e.message); }
try { new RegExp("[b-a]"); } catch (e) { console.log(e.name, e.message); }
try { new RegExp("*"); } catch (e) { console.log(e.name, e.message); }
