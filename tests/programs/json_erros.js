for (const s of ['{"a":}', "{a:1}", "[1,]", "", "{", "[1 2]", '{"a":1,}', "tru", "01", '"abc', "1 2", '{"a" 1}', "nul", "[1,2", '"a\nb"', "-", "1.", '{"a":1 "b":2}', '{"aaaaaaaaaaaaaaaaaaaaaaaa":bbbbbbbbbbbbbbbbbbbb}', '["\\x"]', "undefined", '{"a":1}x', "[1,2,3,4,5,6,7,8,9,10,11,12,13,x]", "x", "trux", "1e", '"\\u12"', '{\n  "a": 1,\n  x\n}']) {
  try { JSON.parse(s); console.log("ok", s); } catch (e) { console.log(e.name + ": " + e.message); }
}
const o = { a: 1 }; o.self = { x: o }; try { JSON.stringify(o); } catch (e) { console.log(e.name, e.message); }
const arr = [1]; arr.push(arr); try { JSON.stringify(arr); } catch (e) { console.log(e.message); }
const o2 = {}; o2.me = o2; try { JSON.stringify(o2); } catch (e) { console.log(e.message); }
