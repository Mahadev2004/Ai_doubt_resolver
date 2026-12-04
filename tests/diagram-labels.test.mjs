import test from 'node:test'
import assert from 'node:assert/strict'
import { visualTargetIds } from '../server/visuals.mjs'
import { reconcileReviewed as reconcileGeometryVisual, reviewedDiagram as chordDiagramFallback } from '../server/reviewed-visuals.mjs'
import { diagramLabelText, vertexLabel } from '../src/components/ai-companion/diagram-labels.ts'
const q={stem:"In a circle with center C and radius \\(6\\sqrt{2}\\) cm, PQ and SR are two parallel chords separated by one of the diameters. If \\(\\angle PQC=45^{\\circ}\\), and the ratio of the perpendicular distance of PQ and SR from C is 3:2, then the area, in sq. cm, of the quadrilateral PQRS is",referenceStatus:'reviewed'}
test('reviewed circle contains actual circle, all vertices, values and angles',()=>{
 const v=chordDiagramFallback(q,'diagram')
 assert.ok(v)
 assert.equal(v.circles.length,1);assert.equal(v.points.length,7);assert.equal(v.angles.length,3)
 assert.ok(v.segments.some(s=>s.from==='S'&&s.to==='R'&&s.label==='4√14 cm'))
 assert.ok(visualTargetIds(v).includes('angle:0'))
 assert.equal(chordDiagramFallback({...q,mode:'hint'},'diagram'),null)
 assert.equal(chordDiagramFallback(q,'solve'),null)
 assert.equal(reconcileGeometryVisual({...q,stem:'different'},{type:'geometry'}).type,'geometry')
})
test('symbolic diagram label formatting preserves values and vertex names',()=>{
 assert.equal(diagramLabelText('6/ sqrt[2]'),'\\(\\frac{6}{\\sqrt{2}}\\)')
 assert.equal(diagramLabelText('4√14 cm'),'\\(4\\sqrt{14}\\) cm')
 assert.equal(diagramLabelText('P (1, 2)'),'P (1, 2)')
 assert.equal(vertexLabel('P','(1, 2)'),'P = (1, 2)')
 assert.equal(vertexLabel('P','P (1, 2)'),'P (1, 2)')
})
