/** Normalize common model notation without inventing numeric values. */
export function diagramMathLabel(value:string):string {
 let s=value.trim().replace(/\\\(|\\\)|\\\[|\\\]|\$/g,'')
 s=s.replace(/(?:\\?sqrt)\s*\[\s*([0-9.]+)\s*\]/gi,'\\sqrt{$1}')
    .replace(/(?:\\?sqrt)\s*\(\s*([0-9.]+)\s*\)/gi,'\\sqrt{$1}')
    .replace(/(?<!\\)\bsqrt\s*\{([0-9.]+)\}/gi,'\\sqrt{$1}')
    .replace(/√\s*(\d+(?:\.\d+)?)/g,'\\sqrt{$1}')
 const m=s.match(/^(.*?)(-?\d+(?:\.\d+)?)\s*\/\s*(\\sqrt\{\d+(?:\.\d+)?\})(.*)$/)
 if(m)s=m[1]+'\\frac{'+m[2]+'}{'+m[3]+'}'+m[4]
 return s
}
export function diagramLabelText(value:string):string {
 const s=diagramMathLabel(value)
 // Only balanced, supported math fragments go to the trusted KaTeX wrapper.
 // Plain vertex names and prose remain plain SVG/HTML text.
 return s.replace(/(\\frac\{-?\d+(?:\.\d+)?\}\{\\sqrt\{\d+(?:\.\d+)?\}\}|\\(?:dfrac|tfrac|frac)\{[^{}]{1,24}\}\{[^{}]{1,24}\}|(?:\d+(?:\.\d+)?)?\\sqrt\{[^{}]{1,24}\}|\\(?:pi|theta|alpha|beta|times|div|circ|angle)\b)/g,(_,m)=>'\\('+m+'\\)')
}
export function vertexLabel(id:string,label?:string):string {
 if(!label||label===id)return id
 return label.startsWith(id)&&(!label[id.length]||/[\s(:=,]/.test(label[id.length]))?label:id+' = '+label
}
