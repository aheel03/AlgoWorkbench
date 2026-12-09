import test from 'node:test';
import assert from 'node:assert/strict';
import { ALGORITHMS, runAlgorithm, parseEdgeList, parseTreeInput, MAX_VIZ_STEPS } from '../shared/visualizer.js';

const run = (id, input, options) => {
  const result = runAlgorithm(id, input, options);
  assert.equal(result.ok, true, result.error);
  return result.trace;
};
const last = trace => trace.steps[trace.steps.length - 1];
const statuses = (step, key = 'nodes') => Object.fromEntries(step.scene[key].map(item => [item.id, item.status]));

test('every catalog example produces a well-formed trace', () => {
  for (const algorithm of ALGORITHMS) {
    const trace = run(algorithm.id, algorithm.example, {});
    assert.ok(trace.steps.length > 3, algorithm.id);
    assert.ok(trace.steps.length <= MAX_VIZ_STEPS, algorithm.id);
    for (const step of trace.steps) {
      assert.ok(step.message.length > 0);
      assert.ok(step.line >= -1 && step.line < algorithm.code.length, `${algorithm.id} line ${step.line}`);
      const ids = new Set(step.scene.nodes.map(node => node.id));
      assert.equal(ids.size, step.scene.nodes.length, `${algorithm.id} unique node ids`);
      for (const edge of step.scene.edges) assert.ok(ids.has(edge.from) && ids.has(edge.to), `${algorithm.id} edge endpoints`);
      for (const node of step.scene.nodes) assert.ok(Number.isFinite(node.x) && Number.isFinite(node.y));
    }
  }
});

test('edge-list parser reports readable errors', () => {
  assert.throws(() => parseEdgeList('1 1'), /self-loops/);
  assert.throws(() => parseEdgeList('1 2\n2 1'), /duplicate/);
  assert.throws(() => parseEdgeList('1 2 3 4'), /expected/);
  assert.throws(() => parseEdgeList('1 bad!'), /valid node name/);
  assert.throws(() => parseEdgeList('', {}), /at least one edge/);
  assert.equal(parseEdgeList('1 2\n2 1', { directed: true }).edges.length, 2);
  assert.throws(() => parseEdgeList('1 2', { weighted: true }), /needs a weight/);
  assert.throws(() => parseEdgeList('1 2 -3', { weighted: true }), /negative/);
  const nodes = Array.from({ length: 31 }, (_, i) => `${i} ${i + 1}`).join('\n');
  assert.throws(() => parseEdgeList(nodes), /Too many nodes/);
});

test('DFS visits in depth-first order and classifies edges', () => {
  const trace = run('dfs', '1 2\n1 3\n2 4\n3 4', {});
  const message = last(trace).message;
  assert.match(message, /1 → 2 → 4 → 3/);
  const final = last(trace);
  const edgeStates = Object.values(statuses(final, 'edges'));
  assert.equal(edgeStates.filter(s => s === 'tree').length, 3);
  assert.equal(edgeStates.filter(s => s === 'back').length, 1, 'the cycle edge is a back edge');
  assert.deepEqual(Object.values(statuses(final)), ['done', 'done', 'done', 'done']);
});

test('DFS on a directed graph respects direction and unreachable nodes', () => {
  const trace = run('dfs', '1 2\n3 1', { directed: true, start: '1' });
  assert.match(last(trace).message, /1 → 2/);
  assert.match(last(trace).message, /1 node\(s\) are not reachable/);
  assert.throws(() => { throw new Error(runAlgorithm('dfs', '1 2', { start: '9' }).error); }, /not in the graph/);
});

test('BFS assigns layer distances', () => {
  const trace = run('bfs', '1 2\n1 3\n2 4\n3 5\n4 6\n5 6', { start: '1' });
  assert.match(last(trace).message, /1=0, 2=1, 3=1, 4=2, 5=2, 6=3/);
  assert.ok(trace.steps.some(step => step.aux[0].title === 'Queue'));
});

test('Dijkstra finds shortest distances and handles stale entries', () => {
  const trace = run('dijkstra', '1 2 7\n1 3 9\n1 6 14\n2 3 10\n2 4 15\n3 4 11\n3 6 2\n4 5 6\n5 6 9', { start: '1' });
  assert.match(last(trace).message, /1=0, 2=7, 3=9, 4=20, 5=20, 6=11/);
  assert.ok(trace.steps.some(step => /stale/.test(step.message)), 'a stale priority-queue entry occurs on this graph');
  const directed = run('dijkstra', '1 2 5\n2 3 1', { directed: true, start: '3' });
  assert.match(last(directed).message, /1=∞, 2=∞, 3=0/);
  assert.equal(runAlgorithm('dijkstra', '1 2 -1', {}).ok, false);
});

test('BST insert, search, delete (all three cases) and inorder', () => {
  const trace = run('bst', '50 30 70 20 40 60 80\nsearch 60\nsearch 65\ninsert 65\ndelete 20\ndelete 60\ndelete 70\ndelete 50\ninorder');
  const inorder = trace.steps.filter(step => step.aux.some(a => a.title === 'Output')).pop();
  assert.deepEqual(inorder.aux.find(a => a.title === 'Output').items, ['30', '40', '65', '80']);
  assert.ok(trace.steps.some(step => /Found 60/.test(step.message)));
  assert.ok(trace.steps.some(step => /65 is not in the tree/.test(step.message)));
  assert.ok(trace.steps.some(step => /leaf/.test(step.message)));
  assert.ok(trace.steps.some(step => /one child/.test(step.message)));
  assert.ok(trace.steps.some(step => /inorder successor/.test(step.message)));
  assert.match(last(trace).message, /4 node\(s\)/);
  const labels = last(trace).scene.nodes.map(node => node.label);
  assert.equal(labels.length, 4);
  assert.ok(!labels.includes('50') && !labels.includes('20'));
  assert.ok(new Set(last(trace).scene.nodes.map(node => node.id)).size === 4);
});

test('BST handles duplicates, empty trees and bad input', () => {
  assert.ok(run('bst', '5 5').steps.some(step => /already in the tree/.test(step.message)));
  assert.ok(run('bst', 'search 4').steps.some(step => /empty/.test(step.message)));
  assert.ok(run('bst', 'delete 4').steps.some(step => /empty/.test(step.message)));
  assert.equal(runAlgorithm('bst', 'frobnicate 4').ok, false);
  assert.equal(runAlgorithm('bst', 'insert').ok, false);
  assert.equal(runAlgorithm('bst', '1.5').ok, false);
  assert.equal(runAlgorithm('bst', '   ').ok, false);
});

test('small-to-large counts distinct colors per subtree and bounds moves', () => {
  const input = '1 2\n1 3\n2 4\n2 5\n3 6\n3 7\nvals 1 2 1 3 2 1 3';
  const trace = run('small-to-large', input, { start: '1' });
  const finalNodes = Object.fromEntries(last(trace).scene.nodes.map(node => [node.id, node.tag]));
  // colors: 1:1 2:2 3:1 4:3 5:2 6:1 7:3 → subtree answers
  assert.deepEqual(finalNodes, { 1: 'ans=3', 2: 'ans=2', 3: 'ans=2', 4: 'ans=1', 5: 'ans=1', 6: 'ans=1', 7: 'ans=1' });
  const moves = Number(last(trace).aux.find(a => a.title === 'Elements moved').items[0].match(/\d+/)[0]);
  assert.ok(moves <= 7 * Math.log2(7), `moves ${moves} within n log n`);
  assert.ok(trace.steps.some(step => /swap/.test(step.message)));
});

test('small-to-large move count stays within n log2 n on a path and random trees', () => {
  const path = Array.from({ length: 29 }, (_, i) => `${i + 1} ${i + 2}`).join('\n');
  const t1 = run('small-to-large', path, {});
  const m1 = Number(last(t1).aux.find(a => a.title === 'Elements moved').items[0].match(/\d+/)[0]);
  assert.ok(m1 <= 30 * Math.log2(30));
  let seed = 7;
  const rnd = n => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  const edges = Array.from({ length: 29 }, (_, i) => `${i + 2} ${rnd(i + 1) + 1}`).join('\n');
  const t2 = run('small-to-large', edges, {});
  const m2 = Number(last(t2).aux.find(a => a.title === 'Elements moved').items[0].match(/\d+/)[0]);
  assert.ok(m2 <= 30 * Math.log2(30));
});

test('tree input validation', () => {
  assert.throws(() => parseTreeInput('1 2\n2 3\n3 1'), /must be a tree/);
  assert.throws(() => parseTreeInput('1 2\n3 4'), /must be a tree/);
  assert.throws(() => parseTreeInput('1 2\nvals 1'), /needs 2 values/);
  assert.equal(parseTreeInput('1 2\nvals 4 5').vals.get('2'), 5);
  assert.equal(runAlgorithm('centroid', '1 2\n2 3\n3 1').ok, false);
});

test('centroid decomposition yields a valid centroid tree', () => {
  const edges = '1 2\n1 3\n2 4\n2 5\n3 6\n3 7\n5 8\n5 9\n7 10\n10 11\n11 12';
  const trace = run('centroid', edges, {});
  const final = last(trace);
  assert.equal(final.scene.nodes.length, 12);
  assert.equal(final.scene.edges.length, 11, 'centroid tree has n-1 edges');
  assert.ok(final.scene.nodes.every(node => node.status === 'centroid' && /^L\d+$/.test(node.tag)));
  const depth = Math.max(...final.scene.nodes.map(node => Number(node.tag.slice(1)))) + 1;
  assert.ok(depth <= Math.floor(Math.log2(12)) + 1, `depth ${depth}`);
  const roots = final.scene.nodes.filter(node => node.tag === 'L0');
  assert.equal(roots.length, 1);
  // every removal message promises pieces of at most half the component
  for (const step of trace.steps.filter(s => /^Remove centroid/.test(s.message))) {
    const component = Number(step.message.match(/≤ (\d+)/)?.[1] ?? 0);
    const sizes = (step.message.match(/of size ([\d, ]+),/)?.[1] ?? '').split(',').map(Number).filter(Boolean);
    for (const size of sizes) assert.ok(size <= component);
  }
});

test('centroid decomposition of a path and a star', () => {
  const path = Array.from({ length: 14 }, (_, i) => `${i + 1} ${i + 2}`).join('\n');
  const p = last(run('centroid', path, {}));
  assert.equal(Math.max(...p.scene.nodes.map(node => Number(node.tag.slice(1)))) + 1, 4);
  const star = Array.from({ length: 10 }, (_, i) => `0 ${i + 1}`).join('\n');
  const s = last(run('centroid', star, {}));
  assert.equal(s.scene.nodes.find(node => node.id === '0').tag, 'L0');
  assert.equal(runAlgorithm('centroid', '1 2').ok, true);
});

test('oversized inputs fail gracefully instead of hanging', () => {
  const ops = Array.from({ length: 61 }, (_, i) => `insert ${i}`).join('\n');
  assert.equal(runAlgorithm('bst', ops).ok, false);
  assert.equal(runAlgorithm('nope', '').ok, false);
});
