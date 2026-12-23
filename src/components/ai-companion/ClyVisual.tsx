'use client'

import { useEffect, createContext, useContext, type ReactNode, type KeyboardEvent } from 'react'
import { Apple, Bike, BookOpen, Bus, CalendarDays, Car, Clock, Cog, Droplet, Factory, House, Landmark, Mail, Milk, Package, PawPrint, Pen, Plane, Shapes, Ship, Shirt, ShoppingBag, Smartphone, Store, Ticket, TrainFront, TreePine, Trophy, Truck, User, Utensils, Volleyball, type LucideIcon } from 'lucide-react'
import { ClyMathText } from './ClyMathText'
import { diagramLabelText, vertexLabel } from './diagram-labels'

/**
 * Draws one validated Cly visual (server/visuals.mjs) inside a reply. Everything is plain SVG or
 * escaped text built from data; the model never supplies markup or code.
 *
 * A highlight also announces itself with a `cly:highlight` window event, so a host page can mark
 * the same words in the question it shows (see src/App.tsx).
 */
export type ClyHighlight = { type: 'highlight'; target: 'question' | 'passage' | 'option'; option?: string; quote: string; before: string; after: string; note?: string }
type Steps = { type: 'steps'; steps: { title: string; detail?: string }[]; caption?: string }
type NumberLine = { type: 'number_line'; min: number; max: number; points: { value: number; label?: string; open?: boolean }[]; ranges: { from: number; to: number; label?: string }[]; caption?: string }
type Venn = { type: 'venn'; sets: string[]; regions: { sets: number[]; value: string }[]; outside?: string; caption?: string }
type BarChart = { type: 'bar_chart'; bars: { label: string; value: number }[]; unit?: string; caption?: string }
type Geometry = { type: 'geometry'; focus?: boolean; points: { id: string; x: number; y: number; label?: string; highlight?: boolean }[]; segments: { from: string; to: string; label?: string; dashed?: boolean; highlight?: boolean }[]; circles: { center: string; radius: number; label?: string }[]; angles?: {a:string; vertex:string; b:string; label?:string}[]; caption?: string }
type TableVisual = { type: 'table'; columns: string[]; rows: string[][]; active: { row: number; col: number }[]; caption?: string }
type Arrangement = { type: 'arrangement'; layout: 'row' | 'circle'; items: { label: string; active?: boolean }[]; caption?: string }
type Ratio = { type: 'ratio'; groups: { label: string; parts: { label: string; value: number }[] }[]; unit?: string; caption?: string }
type EquationVisual = { type: 'equation'; terms: { label: string; active?: boolean }[]; caption?: string }
type Objects = { type: 'objects'; items: { icon: string; label: string; count?: string; each?: string; result?: string }[]; total?: string; caption?: string }
export type ClyVisualSpec = (Objects | ClyHighlight | Steps | NumberLine | Venn | BarChart | Geometry | TableVisual | Arrangement | Ratio | EquationVisual) & { focusTargets?:string[]; hiddenTargets?:string[] }
const PartContext = createContext<{focus:string[];hidden:string[];ask?:(label:string)=>void}>({focus:[],hidden:[]})
function useParts(){const p=useContext(PartContext);return (id:string,label:string)=>({ 'data-cly-part':id, 'data-cly-focused':p.focus.includes(id)?'true':undefined, style:{opacity:p.hidden.includes(id)?0:p.focus.length&&!p.focus.includes(id)?0.36:1,visibility:p.hidden.includes(id)?'hidden' as const:undefined,cursor:p.ask?'pointer':undefined,transition:'opacity 140ms'}, ...(p.ask&&!p.hidden.includes(id)?{role:'button',tabIndex:0,'aria-label':'Ask about '+label,onClick:()=>p.ask?.(label),onKeyDown:(e:KeyboardEvent)=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();p.ask?.(label)}}}:{})})}


export const CLY_HIGHLIGHT_EVENT = 'cly:highlight'

const INK = 'rgb(var(--ink, 32 32 37))'
const MUTED = 'rgb(var(--ink-muted, 119 119 129))'
const ACCENT = 'rgb(var(--indigo, 80 54 255))'
const TINT = 'rgb(var(--indigo-tint, 237 240 255))'
const fmt = (value: number) => Number.isInteger(value) ? String(value) : String(Number(value.toFixed(3)))

function Frame({ caption, label, children }: { caption?: string; label: string; children: ReactNode }) {
  return (
    <figure className="my-1 min-w-0 rounded-xl border border-line bg-paper px-3 py-2.5 [&>svg]:mx-auto [&_[data-cly-focused=true]]:drop-shadow-sm [&_[data-cly-focused=true]]:font-semibold [&_[data-cly-focused=true]]:outline [&_[data-cly-focused=true]]:outline-1 [&_[data-cly-focused=true]]:outline-indigo/50" aria-label={label}>
      {children}
      {caption ? <figcaption className="mt-1.5 text-xs text-ink-muted">{caption}</figcaption> : null}
    </figure>
  )
}

function Highlight({ visual }: { visual: ClyHighlight }) {
  const part = useParts()
  useEffect(() => {
    try { window.dispatchEvent(new CustomEvent(CLY_HIGHLIGHT_EVENT, { detail: visual })) } catch { /* no window */ }
  }, [visual])
  const where = visual.target === 'option' ? `Option ${visual.option}` : visual.target === 'passage' ? 'Passage' : 'Question'
  return (
    <Frame label={`${where}: highlighted text`}>
      <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-indigo">{where}</p>
      <p className="mt-1 text-[13px] leading-6 text-ink-2">
        {visual.before}<mark {...part('quote',visual.quote)} className="rounded bg-indigo-tint px-0.5 font-medium text-ink">{visual.quote}</mark>{visual.after}
      </p>
      {visual.note ? <p className="mt-1 text-xs text-ink-muted">{visual.note}</p> : null}
    </Frame>
  )
}

function StepFlow({ visual }: { visual: Steps }) {
  const part = useParts()
  return (
    <Frame caption={visual.caption} label="Solution steps">
      <ol className="flex flex-wrap items-stretch gap-1.5 text-[12.5px]">
        {visual.steps.map((step, index) => (
          <li key={index} {...part("step:"+index,step.title)} className="flex items-center gap-1.5">
            <span className={`rounded-lg border px-2.5 py-1.5 ${index === visual.steps.length - 1 ? 'border-indigo bg-indigo-tint' : 'border-line-2 bg-paper-2'}`}>
              <span className="font-medium text-ink">{step.title}</span>
              {step.detail ? <span className="block text-[11.5px] text-ink-muted">{step.detail}</span> : null}
            </span>
            {index < visual.steps.length - 1 ? <span aria-hidden className="text-ink-muted">→</span> : null}
          </li>
        ))}
      </ol>
    </Frame>
  )
}

function NumberLineView({ visual }: { visual: NumberLine }) {
  const part = useParts()
  const x = (value: number) => 20 + ((value - visual.min) / (visual.max - visual.min)) * 280
  const ticks = Array.from({ length: 5 }, (_, i) => visual.min + ((visual.max - visual.min) * i) / 4)
  return (
    <Frame caption={visual.caption} label="Number line">
      <svg viewBox="0 0 320 78" className="w-full max-w-sm" role="img">
        <line x1={14} x2={306} y1={40} y2={40} stroke={INK} strokeWidth={1.4} />
        {ticks.map((value, i) => <g key={i}><line x1={x(value)} x2={x(value)} y1={36} y2={44} stroke={MUTED} /><text x={x(value)} y={58} fontSize={10} textAnchor="middle" fill={MUTED}>{fmt(value)}</text></g>)}
        {visual.ranges.map((range, i) => <g key={i} {...part("range:"+i,range.label ?? `${range.from} to ${range.to}`)}><line x1={x(range.from)} x2={x(range.to)} y1={40} y2={40} stroke={ACCENT} strokeWidth={5} strokeLinecap="round" opacity={0.75} />{range.label ? <text x={(x(range.from) + x(range.to)) / 2} y={74} fontSize={10} textAnchor="middle" fill={ACCENT}>{range.label}</text> : null}</g>)}
        {visual.points.map((point, i) => <g key={i} {...part("point:"+i,point.label ?? String(point.value))}><circle cx={x(point.value)} cy={40} r={4.5} fill={point.open ? 'white' : ACCENT} stroke={ACCENT} strokeWidth={1.6} />{point.label ? <text x={x(point.value)} y={26} fontSize={10.5} textAnchor="middle" fill={INK}>{point.label}</text> : null}</g>)}
      </svg>
    </Frame>
  )
}

function VennView({ visual }: { visual: Venn }) {
  const part = useParts()
  const three = visual.sets.length === 3
  const centers = three ? [[124, 56], [196, 56], [160, 108]] : [[125, 80], [195, 80]]
  const r = three ? 44 : 58
  // Label position for each region: the mean of its circles' centres, pushed away from the others.
  const spot = (members: number[]) => {
    if (members.length === visual.sets.length) return three ? [160, 75] : [160, 82]
    const inside = members.map(i => centers[i]!)
    const outside = centers.filter((_, i) => !members.includes(i))
    const mx = inside.reduce((t, c) => t + c[0]!, 0) / inside.length
    const my = inside.reduce((t, c) => t + c[1]!, 0) / inside.length
    const ox = outside.reduce((t, c) => t + c[0]!, 0) / outside.length
    const oy = outside.reduce((t, c) => t + c[1]!, 0) / outside.length
    const k = members.length === 1 ? 0.55 : 0.35
    return [mx + (mx - ox) * k, my + (my - oy) * k]
  }
  return (
    <Frame caption={visual.caption} label="Venn diagram">
      <svg viewBox="0 0 320 170" className="w-full max-w-sm" role="img">
        <rect x={4} y={4} width={312} height={162} rx={10} fill="none" stroke="rgb(var(--line-2, 221 221 225))" />
        {centers.map(([cx, cy], i) => <circle key={i} {...part("set:"+i,visual.sets[i]!)} cx={cx} cy={cy} r={r} fill={ACCENT} fillOpacity={0.08} stroke={ACCENT} strokeWidth={1.4} />)}
        {visual.sets.map((name, i) => { const [cx, cy] = centers[i]!; const dx = three ? (i === 0 ? -1 : i === 1 ? 1 : 0) : (i === 0 ? -1 : 1); return <text key={i} {...part("set:"+i,name)} x={i === 2 ? cx + r + 4 : cx + dx * (r - 6)} y={i === 2 ? cy + r - 6 : cy - r + 4} fontSize={10.5} fontWeight={600} textAnchor={i === 2 ? 'start' : dx < 0 ? 'end' : 'start'} fill={INK}>{name}</text> })}
        {visual.regions.map((region, i) => { const [x, y] = spot(region.sets); return <text key={i} {...part("region:"+i,visual.sets.filter((_,j)=>region.sets.includes(j)).join(" and ")+": "+region.value)} x={x} y={y! + 4} fontSize={12} fontWeight={600} textAnchor="middle" fill={INK}>{region.value}</text> })}
        {visual.outside ? <text {...part("outside","Neither: "+visual.outside)} x={300} y={156} fontSize={11} textAnchor="end" fill={MUTED}>Neither: {visual.outside}</text> : null}
      </svg>
    </Frame>
  )
}

function BarChartView({ visual }: { visual: BarChart }) {
  const part = useParts()
  const max = Math.max(...visual.bars.map(bar => Math.abs(bar.value)), 1)
  return (
    <Frame caption={visual.caption} label="Bar chart">
      <div className="space-y-1.5">
        {visual.bars.map((bar, i) => (
          <div key={i} {...part("bar:"+i,bar.label+": "+bar.value)} className="grid grid-cols-[minmax(0,7rem)_1fr_auto] items-center gap-2 text-[12px]">
            <span className="truncate text-ink-2" title={bar.label}>{bar.label}</span>
            <span className="h-3 rounded-sm" style={{ width: `${Math.max(2, (Math.abs(bar.value) / max) * 100)}%`, background: bar.value < 0 ? MUTED : ACCENT }} />
            <span className="tabular-nums text-ink">{fmt(bar.value)}{visual.unit ? ` ${visual.unit}` : ''}</span>
          </div>
        ))}
      </div>
    </Frame>
  )
}

function GeometryView({ visual }: { visual: Geometry & {focusTargets?:string[]} }) {
  const part=useParts()
  const at = new Map(visual.points.map(p=>[p.id,{x:p.x*2.6,y:p.y*2.6}]))
  const cx=visual.points.reduce((t,p)=>t+p.x*2.6,0)/visual.points.length
  const cy=visual.points.reduce((t,p)=>t+p.y*2.6,0)/visual.points.length
  const lines=visual.segments.flatMap(s=>{const a=at.get(s.from),b=at.get(s.to);return a&&b?[{a,b}]:[]})
  const boxes:{x:number;y:number;w:number;h:number}[]=[]
  const labels:{id:string;label:string;x:number;y:number;w:number;h:number;active:boolean;ax:number;ay:number}[]=[]
  const distance=(x:number,y:number,a:{x:number;y:number},b:{x:number;y:number})=>{const dx=b.x-a.x,dy=b.y-a.y;const t=Math.max(0,Math.min(1,((x-a.x)*dx+(y-a.y)*dy)/(dx*dx+dy*dy||1)));return Math.hypot(x-a.x-t*dx,y-a.y-t*dy)}
  function place(id:string,label:string,ax:number,ay:number,dx:number,dy:number,active:boolean){
    const w=Math.min(180,Math.max(24,label.length*6.8+10)),h=/frac|\/\s*(?:sqrt|\\sqrt|√)/i.test(label)?36:22
    const angle=Math.atan2(dy,dx)
    let best={x:ax+18*Math.cos(angle),y:ay+18*Math.sin(angle),score:Infinity}
    for(const radius of [16,25,38,52,68])for(const delta of [0,0.65,-0.65,1.3,-1.3,2,-2,Math.PI]){
      const x=ax+radius*Math.cos(angle+delta),y=ay+radius*Math.sin(angle+delta)
      const box={x:x-w/2,y:y-h/2,w,h}
      const overlap=boxes.filter(b=>box.x<b.x+b.w+3&&box.x+w+3>b.x&&box.y<b.y+b.h+3&&box.y+h+3>b.y).length
      const crossing=lines.filter(l=>distance(x,y,l.a,l.b)<Math.min(w/2,16)+5).length
      const point=Array.from(at.values()).filter(p=>Math.abs(p.x-x)<w/2+5&&Math.abs(p.y-y)<h/2+5).length
      const ring=visual.circles.filter(c=>{const p=at.get(c.center);return p&&Math.abs(Math.hypot(x-p.x,y-p.y)-c.radius*2.6)<10}).length
      const score=overlap*1000+crossing*100+point*200+ring*80+radius+Math.abs(delta)*8
      if(score<best.score)best={x,y,score}
    }
    boxes.push({x:best.x-w/2,y:best.y-h/2,w,h});labels.push({id,label,x:best.x,y:best.y,w,h,active,ax,ay})
  }
  const selected=visual.focusTargets??[]
  const isActive=(id:string,old?:boolean)=>selected.includes(id)||Boolean(old)
  for(const p of visual.points){const q=at.get(p.id)!;place('point:'+p.id,vertexLabel(p.id,p.label),q.x,q.y,q.x-cx||1,q.y-cy||-1,isActive('point:'+p.id,p.highlight))}
  for(const s of visual.segments){if(!s.label)continue;const a=at.get(s.from),b=at.get(s.to);if(!a||!b)continue;const x=(a.x+b.x)/2,y=(a.y+b.y)/2;let dx=a.y-b.y,dy=b.x-a.x;if(dx*(x-cx)+dy*(y-cy)<0){dx=-dx;dy=-dy}place('line:'+s.from+':'+s.to,s.label,x,y,dx,dy,isActive('line:'+s.from+':'+s.to,s.highlight))}
  for(const [i,c] of visual.circles.entries()){const p=at.get(c.center);if(p&&c.label)place('circle:'+i,c.label,p.x,p.y-c.radius*2.6,0,-1,isActive('circle:'+i))}
  const arcs=(visual.angles??[]).flatMap((a,i)=>{
    const p=at.get(a.vertex),u=at.get(a.a),v=at.get(a.b);if(!p||!u||!v)return []
    const start=Math.atan2(u.y-p.y,u.x-p.x),end=Math.atan2(v.y-p.y,v.x-p.x)
    const sweep=Math.atan2(Math.sin(end-start),Math.cos(end-start));if(Math.abs(sweep)<.02)return []
    const r=Math.min(20,Math.hypot(u.x-p.x,u.y-p.y)*.3,Math.hypot(v.x-p.x,v.y-p.y)*.3);if(r<3)return []
    const a1={x:p.x+r*Math.cos(start),y:p.y+r*Math.sin(start)},a2={x:p.x+r*Math.cos(start+sweep),y:p.y+r*Math.sin(start+sweep)}
    const mid=start+sweep/2,id='angle:'+i
    if(a.label)place(id,a.label,p.x+r*Math.cos(mid),p.y+r*Math.sin(mid),Math.cos(mid),Math.sin(mid),isActive(id))
    return [{id,label:a.label??a.a+a.vertex+a.b,d:`M ${a1.x} ${a1.y} A ${r} ${r} 0 0 ${sweep>0?1:0} ${a2.x} ${a2.y}`}]
  })
  const minX=Math.min(-24,...boxes.map(b=>b.x-10),...visual.circles.map(c=>(at.get(c.center)?.x??0)-c.radius*2.6-10))
  const minY=Math.min(-24,...boxes.map(b=>b.y-10),...visual.circles.map(c=>(at.get(c.center)?.y??0)-c.radius*2.6-10))
  const maxX=Math.max(284,...boxes.map(b=>b.x+b.w+10),...visual.circles.map(c=>(at.get(c.center)?.x??0)+c.radius*2.6+10))
  const maxY=Math.max(284,...boxes.map(b=>b.y+b.h+10),...visual.circles.map(c=>(at.get(c.center)?.y??0)+c.radius*2.6+10))
  return <Frame caption={visual.caption??'Sketch, not to scale'} label="Geometry sketch"><svg viewBox={minX+' '+minY+' '+(maxX-minX)+' '+(maxY-minY)} className="mx-auto w-full max-w-[22rem]" role="img">
    {visual.circles.map((c,i)=>{const p=at.get(c.center);return p?<g key={i} {...part('circle:'+i,c.label??'Circle')}><circle cx={p.x} cy={p.y} r={c.radius*2.6} fill={TINT} fillOpacity={.3} stroke={ACCENT} strokeWidth={isActive('circle:'+i)?4:1.5}/></g>:null})}
    {visual.segments.map((s,i)=>{const a=at.get(s.from),b=at.get(s.to),id='line:'+s.from+':'+s.to;return a&&b?<g key={i} {...part(id,s.from+s.to+(s.label?': '+s.label:''))}><line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={isActive(id,s.highlight)?ACCENT:INK} strokeWidth={isActive(id,s.highlight)?4:1.6} strokeDasharray={s.dashed?'5 4':undefined} strokeLinecap="round"/><line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="transparent" strokeWidth={14}/></g>:null})}
    {arcs.map(a=><g key={a.id} {...part(a.id,a.label)}><path d={a.d} fill="none" stroke={isActive(a.id)?ACCENT:INK} strokeWidth={isActive(a.id)?3:1.4}/></g>)}
    {visual.points.map(p=>{const q=at.get(p.id)!,id='point:'+p.id;return <g key={p.id} {...part(id,p.label??p.id)}><circle cx={q.x} cy={q.y} r={isActive(id,p.highlight)?5:3.2} fill={isActive(id,p.highlight)?ACCENT:INK}/></g>})}
    {labels.map((l,i)=>{const props=part(l.id,l.label);return <g key={i} {...props} style={{...props.style,opacity:props.style.visibility==='hidden'?0:l.active?1:.86}}>{Math.hypot(l.x-l.ax,l.y-l.ay)>32?<line x1={l.ax} y1={l.ay} x2={l.x} y2={l.y} stroke={MUTED} strokeWidth={.7} strokeDasharray="2 3"/>:null}<foreignObject x={l.x-l.w/2} y={l.y-l.h/2} width={l.w} height={l.h}><div style={{display:'flex',alignItems:'center',justifyContent:'center',height:'100%',fontSize:11,fontWeight:l.active?800:600,color:l.active?ACCENT:INK,whiteSpace:'nowrap'}}><span style={{background:'rgba(255,255,255,.94)',borderRadius:3,padding:'0 2px'}}><ClyMathText text={diagramLabelText(l.label)} preserveWhitespace={false}/></span></div></foreignObject></g>})}
  </svg></Frame>
}

function TableView({ visual, ask }: { visual: TableVisual; ask?: (label: string) => void }) {
  const part = useParts()
  return <Frame caption={visual.caption} label="Assignment table"><div className="overflow-x-auto"><table className="w-full border-collapse text-left text-xs"><thead><tr>{visual.columns.map((col, i) => <th key={i} scope="col" className="border-b border-line bg-paper-2 p-2">{col}</th>)}</tr></thead><tbody>{visual.rows.map((row, r) => <tr key={r}>{row.map((cell, c) => <td key={c} {...part("cell:"+r+":"+c,`row ${r+1}, ${visual.columns[c]}: ${cell}`)} className={`border-b border-line p-2 ${visual.active.some(a => a.row === r && a.col === c) ? 'bg-indigo-tint font-semibold' : ''}`}><VisualItem label={cell || '—'} context={`row ${r + 1}, column ${visual.columns[c]}: ${cell || 'unknown'}`} ask={ask}/></td>)}</tr>)}</tbody></table></div></Frame>
}
function VisualItem({ label, context, ask }: { label: string; context?: string; ask?: (label: string) => void }) {
  return ask ? <button type="button" className="break-words rounded px-0.5 text-left hover:underline focus-visible:ring-2 focus-visible:ring-indigo" title="Ask Cly about this element" onClick={() => ask(context ?? label)}>{label}</button> : <span>{label}</span>
}
function ArrangementView({visual,ask}:{visual:Arrangement;ask?:(label:string)=>void}){
 const part=useParts()
 const {focus}=useContext(PartContext)
 const active=(item:Arrangement['items'][number],i:number)=>focus.length?focus.includes('item:'+i):Boolean(item.active)
 const person=(label:string)=>label.replace(/^\d+\s*\(([^)]+)\)$/u,'$1').replace(/^(?:chair|seat)?\s*\d+\s*[:.\-]\s*/iu,'')
 const vacant=(s:string)=>/^(?:\?|empty|vacant|unoccupied|खाली)$/iu.test(s)
 return <Frame caption={visual.caption} label={visual.layout==='circle'?'Clockwise seating arrangement':'Ordering arrangement'}>
 {visual.layout==='circle'?<svg viewBox="0 0 300 280" className="mx-auto w-full max-w-xs" aria-label="Clockwise arrangement" role="img">
 <circle cx={150} cy={140} r={76} fill="none" stroke={MUTED} strokeDasharray="4 4"/>
 {visual.items.map((item,i)=>{
 const angle=-Math.PI/2+i*2*Math.PI/visual.items.length,x=150+100*Math.cos(angle),y=140+100*Math.sin(angle)
 const on=active(item,i),name=person(item.label),empty=vacant(name)
 return <g key={i} {...part('item:'+i,'Chair '+(i+1)+': '+name)}>
 <circle cx={x} cy={y} r={22} fill={on?ACCENT:empty?'white':TINT} stroke={on?ACCENT:MUTED} strokeWidth={on?3:1.2}/>
 <text x={x} y={y-2} fontSize={11} fontWeight={700} textAnchor="middle" fill={on?'white':INK}>{i+1}</text>
 <text x={x} y={y+11} fontSize={9} fontWeight={on?700:500} textAnchor="middle" fill={on?'white':MUTED}>{empty?'Empty':name.length>10?name.slice(0,9)+'…':name}</text>
 </g>})}</svg>:null}
 <ol className="flex flex-wrap justify-center gap-1.5">{visual.items.map((item,i)=><li key={i} {...part('item:'+i,item.label)} className={'rounded-lg border px-2 py-1 text-xs '+(active(item,i)?'border-indigo bg-indigo-tint font-semibold':'border-line-2')}><span className="mr-1 text-ink-muted">{i+1}.</span><VisualItem label={person(item.label)} context={'position '+(i+1)+': '+item.label} ask={ask}/></li>)}</ol></Frame>
}

function RatioPart({id,label,value,color}:{id:string;label:string;value:number;color:string}) {const part=useParts()(id,label);return <div {...part} style={{...part.style,flexGrow:value,flexBasis:0,minWidth:0,background:color}} title={label}/>}
function RatioView({ visual, ask }: { visual: Ratio; ask?: (label: string) => void }) {
  const part = useParts()
  const palette = ['#4f46e5','#0f766e','#b45309','#be185d','#475569','#7c3aed']
  const max = Math.max(...visual.groups.map(g => g.parts.reduce((sum,p)=>sum+p.value,0)))
  return <Frame caption={visual.caption} label="Ratio and mixture model"><div className="space-y-3">{visual.groups.map((group,i) => <div key={i}><div className="text-xs font-semibold">{group.label}</div><div className="my-1 flex h-5 overflow-hidden rounded border border-line" style={{width: `${group.parts.reduce((s,p)=>s+p.value,0)/max*100}%`}}>{group.parts.map((p,j)=><RatioPart key={j} id={"part:"+i+":"+j} label={`${group.label}, ${p.label}: ${p.value}`} value={p.value} color={palette[j]!}/>)}</div><div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">{group.parts.map((p,j)=><span key={j} {...part("part:"+i+":"+j,`${group.label}, ${p.label}: ${p.value}`)} className="flex items-center gap-1"><span aria-hidden style={{background:palette[j]}} className="inline-block h-2 w-2 rounded-sm"/><VisualItem label={`${p.label}: ${fmt(p.value)}${visual.unit ? ' '+visual.unit : ''}`} context={`${group.label}, ${p.label}: ${p.value} ${visual.unit ?? ''}`} ask={ask}/></span>)}</div></div>)}</div></Frame>
}
function EquationView({ visual, ask }: { visual: EquationVisual; ask?: (label: string) => void }) {
  const part = useParts()
  return <Frame caption={visual.caption} label="Highlighted equation"><div className="flex flex-wrap items-baseline gap-1 font-mono text-sm">{visual.terms.map((term,i)=><span key={i} {...part("term:"+i,term.label)} className={term.active ? 'rounded bg-indigo-tint px-1 font-semibold ring-1 ring-indigo/40' : ''}><ClyMathText text={"\\("+term.label+"\\)"} preserveWhitespace={false} /></span>)}</div></Frame>
}

const OBJECT_ICONS: Record<string, LucideIcon> = { person: User, book: BookOpen, pen: Pen, fruit: Apple, box: Package, car: Car, bus: Bus, truck: Truck, train: TrainFront, plane: Plane, boat: Ship, bike: Bike, house: House, shop: Store, factory: Factory, machine: Cog, ticket: Ticket, bottle: Milk, water: Droplet, clock: Clock, day: CalendarDays, shirt: Shirt, phone: Smartphone, bag: ShoppingBag, animal: PawPrint, tree: TreePine, bank: Landmark, ball: Volleyball, trophy: Trophy, letter: Mail, food: Utensils }
/** A small picture of a thing in the question (names: OBJECT_ICONS in server/visuals.mjs). */
function ObjectIcon({ name }: { name: string }) {
  const own = name === 'chair' ? <path d="M7 3v18M7 13h10v8" /> : name === 'table' ? <path d="M2 8h20M5 8v12M19 8v12M5 12h14" /> : name === 'coin' ? <><circle cx={12} cy={12} r={9} /><path d="M9 8h6M9 11h6M9 8c5 0 5 5.5 0 5.5l4.5 4" /></> : null
  if (own) return <svg aria-hidden viewBox="0 0 24 24" className="size-20" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round">{own}</svg>
  const Icon = OBJECT_ICONS[name] ?? Shapes
  return <Icon aria-hidden className="size-20" strokeWidth={1.3} />
}
function ObjectsView({ visual }: { visual: Objects }) {
  const part = useParts()
  const math = (value: string) => <ClyMathText text={diagramLabelText(value)} preserveWhitespace={false} />
  return <Frame caption={visual.caption} label="Things in the question"><div className="flex flex-wrap items-stretch justify-center gap-x-4 gap-y-3 py-2">
    {visual.items.map((item, i) => <div key={i} className="contents">
      {i && visual.total ? <span aria-hidden className="self-center text-xl text-ink-muted">+</span> : null}
      <div {...part('item:' + i, [item.label, [item.count, item.each].filter(Boolean).join(' × '), item.result].filter(Boolean).join(', '))} className="flex min-w-32 max-w-56 flex-col items-center rounded-xl bg-paper-2 px-4 py-3 text-center">
        <span className="text-indigo"><ObjectIcon name={item.icon} /></span>
        {item.count || item.each ? <span className="mt-2 text-xl font-semibold tabular-nums text-ink">{item.count ? math(item.count) : null}{item.count && item.each ? ' × ' : null}{item.each ? math(item.each) : null}</span> : null}
        {item.result ? <span className="text-lg font-semibold tabular-nums text-indigo">{item.count || item.each ? '= ' : null}{math(item.result)}</span> : null}
        <span className="mt-1 text-xs text-ink-2">{item.label}</span>
      </div>
    </div>)}
    {visual.total ? <><span aria-hidden className="self-center text-xl text-ink-muted">=</span><span {...part('total', 'Total: ' + visual.total)} className="self-center rounded-xl bg-indigo-tint px-4 py-3 text-xl font-semibold text-ink">{math(visual.total)}</span></> : null}
  </div></Frame>
}

/** Parses a ```cly-visual block; returns null for anything unexpected. */
export function parseClyVisual(source: string): ClyVisualSpec | null {
  try {
    const value = JSON.parse(source) as ClyVisualSpec
    return value && typeof value === 'object' && typeof value.type === 'string' ? value : null
  } catch { return null }
}

function ClyVisualBody({ visual }: { visual: ClyVisualSpec }) {
  try {
    if (visual.type === 'table' && Array.isArray(visual.columns) && Array.isArray(visual.rows) && Array.isArray(visual.active) && visual.rows.every(row => Array.isArray(row) && row.length === visual.columns.length)) return <TableView visual={visual} />
    if (visual.type === 'arrangement' && Array.isArray(visual.items) && visual.items.length > 1) return <ArrangementView visual={visual} />
    if (visual.type === 'ratio' && Array.isArray(visual.groups) && visual.groups.length && visual.groups.every(g => Array.isArray(g.parts) && g.parts.length && g.parts.some(p => p.value > 0))) return <RatioView visual={visual} />
    if (visual.type === 'equation' && Array.isArray(visual.terms)) return <EquationView visual={visual} />
    if (visual.type === 'objects' && Array.isArray(visual.items) && visual.items.length) return <ObjectsView visual={visual} />
    if (visual.type === 'highlight') return <Highlight visual={visual} />
    if (visual.type === 'steps' && Array.isArray(visual.steps)) return <StepFlow visual={visual} />
    if (visual.type === 'number_line' && Array.isArray(visual.points)) return <NumberLineView visual={visual} />
    if (visual.type === 'venn' && Array.isArray(visual.sets)) return <VennView visual={visual} />
    if (visual.type === 'bar_chart' && Array.isArray(visual.bars)) return <BarChartView visual={visual} />
    if (visual.type === 'geometry' && Array.isArray(visual.points)) return <GeometryView visual={visual} />
  } catch { /* fall through */ }
  return null
}

export function ClyVisual({visual,onAsk}:{visual:ClyVisualSpec;onAsk?:(label:string)=>void}){
  return <PartContext.Provider value={{focus:visual.focusTargets??[],hidden:visual.hiddenTargets??[],ask:onAsk}}><ClyVisualBody visual={visual} /></PartContext.Provider>
}
