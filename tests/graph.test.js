import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseGraphInput,
  syncLayoutNodes,
  arrangeGraph,
  stepForceLayout,
  arrangeAsTree,
  edgeGeometry,
  edgeVisualState,
  serializeGraphSvg,
  toWhiteboardElements,
  GRAPH_PRESETS,
} from '../shared/graph.js';
import { boardDocumentSchema, emptyDocument } from '../shared/whiteboard.js';

test('parses undirected, weighted, isolated, and N M header graphs', () => {
  const weighted = parseGraphInput('1 2 10\n2 3 -5\n4', { mode: 'undirected' });
  assert.equal(weighted.nodes.length, 4);
  assert.equal(weighted.edges.length, 2);
  assert.equal(weighted.edges[0].weight, '10');
  assert.equal(weighted.issues.length, 0);

  const header = parseGraphInput('5 2\n0 1\n1 2', { mode: 'undirected', firstLineHeader: true, zeroIndexed: true });
  assert.deepEqual(header.nodes.map(n => n.id), ['0', '1', '2', '3', '4']);
  assert.equal(header.edges.length, 2);
  assert.equal(header.issues.length, 0);

  const mismatchHeader = parseGraphInput('3 4\n1 2', { mode: 'undirected', firstLineHeader: true });
  assert.ok(mismatchHeader.issues.some(issue => issue.message.includes('Declares') || issue.message.includes('declares')));
});

test('parses Option A flow syntax and validates overflow, negative flow, and conservation', () => {
  const validFlow = parseGraphInput(GRAPH_PRESETS.flow.input, { mode: 'flow', sourceId: '1', sinkId: '6' });
  assert.equal(validFlow.issues.length, 0);
  assert.equal(validFlow.flowSummary?.valid, true);
  assert.equal(validFlow.flowSummary?.netFlow, 15);
  assert.deepEqual(validFlow.flowSummary?.unbalancedNodes, []);
  assert.equal(edgeVisualState(validFlow.edges[0], 'flow'), 'saturated');
  assert.equal(edgeVisualState(validFlow.edges[1], 'flow'), 'active');
  assert.equal(edgeVisualState(validFlow.edges[5], 'flow'), 'zero');

  const invalid = parseGraphInput('1 2 12/10\n2 3 -2/5\n3 4 4/-1\n4 5 bad/cap\n5 6 7', {
    mode: 'flow',
    sourceId: '1',
    sinkId: '6',
  });
  assert.equal(invalid.edges[0].flowInvalid, true);
  assert.equal(edgeVisualState(invalid.edges[0], 'flow'), 'invalid');
  assert.equal(edgeVisualState(invalid.edges[1], 'flow'), 'invalid');
  assert.equal(edgeVisualState(invalid.edges[2], 'flow'), 'invalid');
  assert.equal(edgeVisualState(invalid.edges[3], 'flow'), 'invalid');
  assert.equal(edgeVisualState(invalid.edges[4], 'flow'), 'zero');
  assert.equal(invalid.flowSummary?.valid, false);
  assert.ok(invalid.issues.some(i => i.line === 1 && i.message.includes('exceeds capacity')));
  assert.ok(invalid.issues.some(i => i.line === 2 && i.message.includes('negative')));
  assert.ok(invalid.issues.some(i => i.line === 3 && i.message.includes('Capacity')));
  assert.ok(invalid.issues.some(i => i.line === 4 && i.message.includes('cap')));
  assert.ok(invalid.flowSummary?.unbalancedNodes.includes('2'));
  assert.ok(invalid.issues.some(i => i.line === null && i.message.includes('flow conservation')));
});

test('antiparallel directed edges bow in opposite directions and self-loops generate valid paths', () => {
  const parsed = parseGraphInput('1 2\n2 1\n3 3', { mode: 'directed' });
  const layout = syncLayoutNodes(null, parsed.nodes);
  layout.get('1').x = -100; layout.get('1').y = 0;
  layout.get('2').x = 100; layout.get('2').y = 0;
  const g1 = edgeGeometry(parsed.edges[0], layout.get('1'), layout.get('2'));
  const g2 = edgeGeometry(parsed.edges[1], layout.get('2'), layout.get('1'));
  assert.ok(g1.path.includes('Q ') && g2.path.includes('Q '));
  assert.notEqual(Math.sign(g1.labelPos.y), Math.sign(g2.labelPos.y));
  const loop = edgeGeometry(parsed.edges[2], layout.get('3'), layout.get('3'));
  assert.ok(loop.path.includes('C '));
});

test('force-directed gravity simulation converges without NaN', () => {
  const parsed = parseGraphInput(GRAPH_PRESETS.flow.input, { mode: 'flow' });
  const layout = syncLayoutNodes(null, parsed.nodes);
  let lastEnergy = Infinity;
  for (let step = 0; step < 300; step++) {
    const { energy } = stepForceLayout(layout, parsed.edges);
    assert.ok(Number.isFinite(energy));
    lastEnergy = energy;
  }
  assert.ok(lastEnergy < 1);
  for (const node of layout.values()) {
    assert.ok(Number.isFinite(node.x) && Number.isFinite(node.y));
  }
});

test('automatic layout keeps branches and cycle edges clear with gravity running', () => {
  const ring = Array.from({ length: 20 }, (_, i) => `${i} ${(i + 1) % 20}`).join('\n');
  for (const input of ['1 2\n2 3\n3 4\n4 5\n3 6\n6 7', ring + '\na b\nb c\nc a\nisolated']) {
    const graph = parseGraphInput(input);
    const positions = syncLayoutNodes(null, graph.nodes);
    arrangeGraph(graph, positions);
    for (const steps of [0, 300]) {
      for (let i = 0; i < steps; i++) stepForceLayout(positions, graph.edges);
      for (const edge of graph.edges) {
        const a = positions.get(edge.source), b = positions.get(edge.target);
        const dx = b.x - a.x, dy = b.y - a.y;
        for (const p of positions.values()) {
          if (p === a || p === b) continue;
          const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
          assert.ok(Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy) > 22, `edge crosses node ${p.id}`);
        }
      }
      // Non-adjacent straight edges cross when each straddles the other's line.
      const side = (a, b, p) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
      for (const [i, edge] of graph.edges.entries()) {
        const a = positions.get(edge.source), b = positions.get(edge.target);
        for (const other of graph.edges.slice(i + 1)) {
          const c = positions.get(other.source), d = positions.get(other.target);
          assert.ok(side(a, b, c) * side(a, b, d) >= 0 || side(c, d, a) * side(c, d, b) >= 0);
        }
      }
    }
    const pinned = positions.values().next().value;
    pinned.x = 423; pinned.y = -100; pinned.pinned = true;
    arrangeGraph(graph, positions);
    assert.deepEqual([pinned.x, pinned.y], [423, -100]);
  }
});

test('SVG export escapes labels and Whiteboard bridge produces valid board documents', () => {
  const parsed = parseGraphInput('A <B> 3/5\n<B> C 2/2', { mode: 'flow' });
  const layout = syncLayoutNodes(null, parsed.nodes);
  const svg = serializeGraphSvg(parsed, layout, { mode: 'flow', sourceId: 'A', sinkId: 'C' });
  assert.ok(svg.includes('&lt;B&gt;'));
  assert.ok(!svg.includes('<B>'));
  const elements = toWhiteboardElements(parsed, layout, { mode: 'flow', sourceId: 'A', sinkId: 'C' });
  const doc = { ...emptyDocument(), elements };
  assert.ok(boardDocumentSchema.safeParse(doc).success);
});

test('arrangeAsTree layers nodes top-down by BFS depth without overlaps', () => {
  const parsed = parseGraphInput(GRAPH_PRESETS.tree.input, GRAPH_PRESETS.tree);
  const layout = syncLayoutNodes(null, parsed.nodes);
  arrangeAsTree(parsed, layout, GRAPH_PRESETS.tree);
  assert.ok(layout.get('1').y < layout.get('2').y);
  assert.equal(layout.get('2').y, layout.get('3').y);
  assert.ok(layout.get('2').y < layout.get('4').y);
  assert.notEqual(layout.get('4').x, layout.get('5').x);
});
