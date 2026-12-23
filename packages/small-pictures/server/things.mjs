// Words in a statement that a small picture stands for. Left out on purpose: words that usually mean
// something else in a question ("table", "letter", "plane", "taps", "solution").
const THINGS = Object.entries({
  chair: 'chairs?', table: 'tables', ticket: 'tickets?', train: 'trains?', plane: 'aeroplanes?|airplanes?|aircraft|flights?', boat: 'boats?|ships?', bus: 'bus(?:es)?', truck: 'trucks?|lorr(?:y|ies)',
  person: 'persons?|people|m[ea]n|wom[ea]n|boys?|girls?|child(?:ren)?|students?|teachers?|workers?|labou?rers?|employees?|friends?|players?|customers?|passengers?|members?|voters?|candidates?|families|complete (?:a|the) (?:task|work|job)|works? (?:alone|twice|thrice|together)',
  book: 'books?|notebooks?', pen: 'pens?|pencils?', fruit: 'fruits?|apples?|mangoe?s?|oranges?|bananas?', box: 'box(?:es)?|packets?|cartons?|parcels?|goods|exports?|imports?',
  coin: 'coins?|rupees?|rs|loans?|invest(?:s|ed|ments?)?|(?:simple|compound) interest|salary|salaries|prices?|priced|profit|discount|₹', car: 'cars?|vehicles?|km|kmph|speeds?', bike: 'bikes?|bicycles?|motorcycles?|cyclists?',
  house: 'houses?|flats|apartments?|hotels?|rooms?', shop: 'shops?|stores?', factory: 'factor(?:y|ies)|warehouses?', machine: 'machines?', bottle: 'milk|litres?|liters?|mixtures?|vessels?|containers?|alcohol|acid|bottles?|jars?', water: 'pipes?|tanks?|cisterns?',
  shirt: 'shirts?|clothes|sarees?', phone: 'phones?|mobiles?|laptops?|computers?', bag: 'bags?|sacks?', animal: 'cows?|horses?|goats?|sheep|animals?', tree: 'trees?|plants?|saplings?', ball: 'balls?', food: 'sandwich(?:es)?|pizzas?|burgers?|cakes?|chocolates?|sweets?|dish(?:es)?|meals?',
}).map(([icon, words]) => [icon, new RegExp(`(?<![a-z])(?:${words})(?![a-z])`, 'i')])
const FIGURE = /\b(?:triangles?|circles?|rhombus|parallelograms?|quadrilaterals?|trapezi(?:um|a)|hexagons?|polygons?|chords?|cylinders?|cones?|spheres?|cubes?|cuboids?|coordinates)\b/i

/** The small pictures that fit a QA or DILR question's statement, in the order it names them; none for a figure or VARC. */
export function thingsIn(question) {
  if (/varc/i.test(question?.section ?? '')) return []
  const text = `${question?.stem ?? ''} ${question?.context ?? ''}`
  if (FIGURE.test(text)) return []
  return THINGS.map(([icon, words]) => [text.search(words), icon]).filter(([at]) => at >= 0).sort((a, b) => a[0] - b[0]).slice(0, 4).map(([, icon]) => icon)
}
