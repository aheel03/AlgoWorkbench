// Step-by-step traces for the Algorithm Visualizer.
//
// Every algorithm is run once, up front, and recorded as a list of steps. A step is a complete,
// self-contained snapshot (a scene to draw, the highlighted pseudo-code line, a sentence explaining
// what just happened, and some auxiliary data such as a stack or a set table). The UI therefore only
// has to draw step N, which keeps playback, scrubbing and stepping backwards trivial.

export const MAX_VIZ_NODES = 30;
export const MAX_VIZ_EDGES = 80;
export const MAX_VIZ_STEPS = 1500;
export const MAX_BST_OPERATIONS = 60;
export const MAX_BST_NODES = 40;

const WIDTH = 800;
const HEIGHT = 520;
const MARGIN = 46;
const ID_PATTERN = /^[A-Za-z0-9_]{1,6}$/;

class VizError extends Error {}
class StepLimitError extends Error {}

export function compareIds(a, b) {
  const na = Number(a);
  const nb = Number(b);
  if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
  return a < b ? -1 : a > b ? 1 : 0;
}

/* ------------------------------------------------------------------ input parsing */

export function parseEdgeList(text, options = {}) {
  const { directed = false, weighted = false } = options;
  const nodeSet = new Set();
  const edges = [];
  const seen = new Set();
  String(text ?? '').split(/\r?\n/).forEach((raw, index) => {
    const line = raw.replace(/#.*/, '').trim();
    if (!line) return;
    const lineNo = index + 1;
    const tokens = line.split(/[\s,]+/).filter(Boolean);
    if (tokens.length > 3) throw new VizError(`Line ${lineNo}: expected "u v" or "u v w", got ${tokens.length} values.`);
    for (const token of tokens.slice(0, 2)) {
      if (!ID_PATTERN.test(token)) throw new VizError(`Line ${lineNo}: "${token}" is not a valid node name (use letters, digits or _, up to 6 characters).`);
    }
    if (tokens.length === 1) { nodeSet.add(tokens[0]); }
    else {
      const [u, v] = tokens;
      if (u === v) throw new VizError(`Line ${lineNo}: self-loops (${u} ${v}) are not supported.`);
      let w = 1;
      if (tokens.length === 3) {
        w = Number(tokens[2]);
        if (!Number.isFinite(w)) throw new VizError(`Line ${lineNo}: "${tokens[2]}" is not a number.`);
      } else if (weighted) throw new VizError(`Line ${lineNo}: this algorithm needs a weight, written "u v w".`);
      if (weighted && w < 0) throw new VizError(`Line ${lineNo}: negative weights are not allowed (Dijkstra needs w ≥ 0).`);
      const key = directed ? `${u}>${v}` : [u, v].sort(compareIds).join('-');
      if (seen.has(key)) throw new VizError(`Line ${lineNo}: duplicate edge ${u} ${v}.`);
      seen.add(key);
      nodeSet.add(u); nodeSet.add(v);
      edges.push({ id: `e${edges.length}`, u, v, w, curve: 0 });
    }
    if (nodeSet.size > MAX_VIZ_NODES) throw new VizError(`Too many nodes: the visualizer supports at most ${MAX_VIZ_NODES}.`);
    if (edges.length > MAX_VIZ_EDGES) throw new VizError(`Too many edges: the visualizer supports at most ${MAX_VIZ_EDGES}.`);
  });
  const nodes = [...nodeSet].sort(compareIds);
  if (!nodes.length) throw new VizError('Enter at least one edge, for example "1 2".');
  const adj = new Map(nodes.map(node => [node, []]));
  const edgeOf = new Map();
  for (const edge of edges) {
    adj.get(edge.u).push({ to: edge.v, edge });
    edgeOf.set(`${edge.u}|${edge.v}`, edge.id);
    if (!directed) { adj.get(edge.v).push({ to: edge.u, edge }); edgeOf.set(`${edge.v}|${edge.u}`, edge.id); }
  }
  for (const list of adj.values()) list.sort((a, b) => compareIds(a.to, b.to));
  if (directed) {
    const keys = new Set(edges.map(edge => `${edge.u}>${edge.v}`));
    for (const edge of edges) if (keys.has(`${edge.v}>${edge.u}`)) edge.curve = compareIds(edge.u, edge.v) < 0 ? 1 : -1;
  }
  return { nodes, edges, adj, edgeOf, directed, weighted };
}

function isConnected(graph) {
  const seen = new Set([graph.nodes[0]]);
  const queue = [graph.nodes[0]];
  while (queue.length) {
    const u = queue.shift();
    for (const { to } of graph.adj.get(u)) if (!seen.has(to)) { seen.add(to); queue.push(to); }
  }
  return seen.size === graph.nodes.length;
}

export function parseTreeInput(text) {
  const kept = [];
  let valsTokens = null;
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const match = raw.replace(/#.*/, '').trim().match(/^vals?\s*[:=]?\s+(.*)$/i);
    if (match) valsTokens = match[1].split(/[\s,]+/).filter(Boolean); else kept.push(raw);
  }
  const graph = parseEdgeList(kept.join('\n'), { directed: false });
  const n = graph.nodes.length;
  if (graph.edges.length !== n - 1 || !isConnected(graph)) {
    throw new VizError(`This must be a tree: ${n} node${n === 1 ? '' : 's'} need exactly ${n - 1} edge${n === 2 ? '' : 's'}, connected, with no cycles (you gave ${graph.edges.length}).`);
  }
  const vals = new Map();
  if (valsTokens) {
    if (valsTokens.length !== n) throw new VizError(`"vals" needs ${n} values, one per node in ascending node order (you gave ${valsTokens.length}).`);
    valsTokens.forEach((token, i) => {
      if (!/^-?\d{1,4}$/.test(token)) throw new VizError(`"${token}" in the vals line is not a small integer.`);
      vals.set(graph.nodes[i], Number(token));
    });
  } else graph.nodes.forEach((node, i) => vals.set(node, (i * 5 + 2) % 4 + 1));
  return { graph, vals, hasVals: Boolean(valsTokens) };
}

/* ------------------------------------------------------------------ layout */

function rootedChildren(graph, root) {
  const children = new Map(graph.nodes.map(node => [node, []]));
  const seen = new Set([root]);
  const queue = [root];
  while (queue.length) {
    const u = queue.shift();
    for (const { to } of graph.adj.get(u)) {
      if (seen.has(to)) continue;
      seen.add(to); children.get(u).push(to); queue.push(to);
    }
  }
  return children;
}

function tidyGrid(children, root) {
  const raw = new Map();
  let leaf = 0;
  (function walk(u, depth) {
    const kids = children.get(u) || [];
    if (!kids.length) { raw.set(u, { c: leaf++, r: depth }); return; }
    kids.forEach(kid => walk(kid, depth + 1));
    raw.set(u, { c: (raw.get(kids[0]).c + raw.get(kids[kids.length - 1]).c) / 2, r: depth });
  })(root, 0);
  return raw;
}

function fitGrid(raw) {
  if (!raw.size) return { positions: new Map(), width: WIDTH, height: HEIGHT };
  let cMin = Infinity, cMax = -Infinity, rMin = Infinity, rMax = -Infinity;
  for (const { c, r } of raw.values()) { cMin = Math.min(cMin, c); cMax = Math.max(cMax, c); rMin = Math.min(rMin, r); rMax = Math.max(rMax, r); }
  const cSpan = cMax - cMin;
  const rSpan = rMax - rMin;
  const sx = Math.max(46, Math.min(96, (WIDTH - 2 * MARGIN) / Math.max(1, cSpan)));
  const sy = Math.max(58, Math.min(92, (HEIGHT - 2 * MARGIN) / Math.max(1, rSpan)));
  const width = Math.max(WIDTH, cSpan * sx + 2 * MARGIN);
  const height = Math.max(HEIGHT, rSpan * sy + 2 * MARGIN);
  const offX = (width - cSpan * sx) / 2;
  const offY = Math.max(MARGIN, (height - rSpan * sy) / 2);
  const positions = new Map();
  for (const [id, { c, r }] of raw) positions.set(id, { x: offX + (c - cMin) * sx, y: offY + (r - rMin) * sy });
  return { positions, width, height };
}

function forceLayout(nodes, edges) {
  const n = nodes.length;
  if (n === 1) return { positions: new Map([[nodes[0], { x: WIDTH / 2, y: HEIGHT / 2 }]]), width: WIDTH, height: HEIGHT };
  const index = new Map(nodes.map((id, i) => [id, i]));
  const pos = nodes.map((id, i) => {
    const angle = (2 * Math.PI * i) / n;
    return { x: Math.cos(angle) * 200 + ((i * 37) % 11 - 5) * 0.7, y: Math.sin(angle) * 200 + ((i * 53) % 11 - 5) * 0.7 };
  });
  const k = 92;
  let temperature = 70;
  for (let step = 0; step < 300; step++) {
    const disp = pos.map(() => ({ x: 0, y: 0 }));
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const dx = pos[i].x - pos[j].x, dy = pos[i].y - pos[j].y;
      const d = Math.max(0.01, Math.hypot(dx, dy));
      const force = (k * k) / d;
      disp[i].x += (dx / d) * force; disp[i].y += (dy / d) * force;
      disp[j].x -= (dx / d) * force; disp[j].y -= (dy / d) * force;
    }
    for (const edge of edges) {
      const i = index.get(edge.u), j = index.get(edge.v);
      const dx = pos[i].x - pos[j].x, dy = pos[i].y - pos[j].y;
      const d = Math.max(0.01, Math.hypot(dx, dy));
      const force = (d * d) / k;
      disp[i].x -= (dx / d) * force; disp[i].y -= (dy / d) * force;
      disp[j].x += (dx / d) * force; disp[j].y += (dy / d) * force;
    }
    for (let i = 0; i < n; i++) {
      disp[i].x -= pos[i].x * 0.03; disp[i].y -= pos[i].y * 0.03;
      const length = Math.max(0.01, Math.hypot(disp[i].x, disp[i].y));
      const limited = Math.min(length, temperature);
      pos[i].x += (disp[i].x / length) * limited; pos[i].y += (disp[i].y / length) * limited;
    }
    temperature = Math.max(1, temperature * 0.985);
  }
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of pos) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); }
  const scale = Math.min(1.5, (WIDTH - 2 * MARGIN) / Math.max(1, maxX - minX), (HEIGHT - 2 * MARGIN) / Math.max(1, maxY - minY));
  const positions = new Map();
  nodes.forEach((id, i) => positions.set(id, {
    x: WIDTH / 2 + (pos[i].x - (minX + maxX) / 2) * scale,
    y: HEIGHT / 2 + (pos[i].y - (minY + maxY) / 2) * scale,
  }));
  return { positions, width: WIDTH, height: HEIGHT };
}

function layoutFor(graph, root) {
  if (!graph.directed && graph.edges.length === graph.nodes.length - 1 && isConnected(graph)) {
    return fitGrid(tidyGrid(rootedChildren(graph, root), root));
  }
  return forceLayout(graph.nodes, graph.edges);
}

/* ------------------------------------------------------------------ recording helpers */

// Mutable view of a graph; scene() freezes the current colors into a drawable snapshot.
function graphScene(graph, layout) {
  const ns = new Map(graph.nodes.map(node => [node, 'idle']));
  const tg = new Map();
  const es = new Map(graph.edges.map(edge => [edge.id, 'idle']));
  return {
    ns, tg, es,
    adj: u => graph.adj.get(u),
    edgeId: (a, b) => graph.edgeOf.get(`${a}|${b}`),
    scene() {
      return {
        width: layout.width,
        height: layout.height,
        nodes: graph.nodes.map(id => ({ id, label: id, x: layout.positions.get(id).x, y: layout.positions.get(id).y, status: ns.get(id), tag: tg.get(id) ?? '' })),
        edges: graph.edges.map(edge => ({
          id: edge.id, from: edge.u, to: edge.v, status: es.get(edge.id),
          label: graph.weighted ? String(edge.w) : '', directed: graph.directed, curve: edge.curve,
        })),
      };
    },
  };
}

function pickStart(graph, requested) {
  const wanted = String(requested ?? '').trim();
  if (!wanted) return graph.nodes[0];
  if (!graph.adj.has(wanted)) throw new VizError(`Node "${wanted}" is not in the graph. Nodes: ${graph.nodes.join(', ')}.`);
  return wanted;
}

function settle(f, edgeId, before, fallback) {
  f.es.set(edgeId, before === 'tree' || before === 'back' ? before : fallback);
}

const NODE_LEGEND = {
  idle: 'Untouched',
  frontier: 'Waiting',
  current: 'Being processed',
  done: 'Finished',
  compare: 'Compared',
  found: 'Result',
  removed: 'Removed',
  comp: 'In current component',
  centroid: 'Centroid',
};
const EDGE_LEGEND = { tree: 'Used / tree edge', active: 'Being examined', back: 'Back (cycle) edge', skip: 'Ignored', removed: 'Deleted' };
function legend(nodeStatuses, edgeStatuses, overrides = {}) {
  return [
    ...nodeStatuses.map(status => ({ kind: 'node', status, label: overrides[status] || NODE_LEGEND[status] })),
    ...edgeStatuses.map(status => ({ kind: 'edge', status, label: overrides[`edge-${status}`] || EDGE_LEGEND[status] })),
  ];
}

/* ------------------------------------------------------------------ DFS */

function traceDFS(graph, startOption, steps) {
  const start = pickStart(graph, startOption);
  const f = graphScene(graph, layoutFor(graph, start));
  const visited = new Set(), onStack = new Set(), disc = new Map(), stack = [], order = [];
  let clock = 0;
  const emit = (line, message) => steps.push({
    line, message, scene: f.scene(),
    aux: [{ title: 'Call stack', items: [...stack], mark: stack.length - 1, hint: 'top is the last item' }, { title: 'Visit order', items: [...order] }],
  });
  emit(-1, `Depth-first search from ${start}: follow one path as deep as it goes, then back up and try the next branch.`);
  const visit = (u, viaEdge) => {
    visited.add(u); onStack.add(u); stack.push(u); order.push(u); disc.set(u, ++clock);
    f.ns.set(u, 'current'); f.tg.set(u, `${disc.get(u)}/`);
    emit(1, `Enter ${u}: mark it visited, stamp discovery time ${disc.get(u)}, and push it on the call stack.`);
    for (const { to: v, edge } of f.adj(u)) {
      if (edge.id === viaEdge) {
        emit(2, `${v} is the parent we came from (the tree edge), so there is nothing new to do for that neighbor.`);
        continue;
      }
      const before = f.es.get(edge.id);
      f.es.set(edge.id, 'active');
      emit(2, graph.directed ? `Look at the edge ${u} → ${v}.` : `Look at neighbor ${v} of ${u}.`);
      if (!visited.has(v)) {
        f.es.set(edge.id, 'tree'); f.ns.set(u, 'frontier');
        emit(3, `${v} has not been visited, so ${edge.u}${graph.directed ? ' → ' : '–'}${edge.v} becomes a tree edge and we recurse into ${v}.`);
        visit(v, edge.id);
        f.ns.set(u, 'current');
        emit(2, `Back in ${u} after finishing ${v}. Continue with the next neighbor.`);
      } else if (before === 'tree' || before === 'back') {
        f.es.set(edge.id, before);
        emit(5, `${v} is already visited, and this edge was classified when we saw it from the other end.`);
      } else if (onStack.has(v)) {
        f.es.set(edge.id, 'back');
        emit(5, `${v} is already on the call stack: this is a back edge to an ancestor, so the graph contains a cycle.`);
      } else {
        f.es.set(edge.id, 'skip');
        const kind = graph.directed ? (disc.get(v) > disc.get(u) ? 'a forward edge to an already finished descendant' : 'a cross edge to an already finished node') : 'an edge to an already finished node';
        emit(5, `${v} is already visited. This is ${kind}, so we ignore it.`);
      }
    }
    f.ns.set(u, 'done'); f.tg.set(u, `${disc.get(u)}/${++clock}`);
    stack.pop(); onStack.delete(u);
    emit(6, `Every neighbor of ${u} is handled: finish it at time ${clock} and pop it off the stack. The label shows discovery/finish.`);
  };
  visit(start, null);
  const missed = graph.nodes.length - order.length;
  emit(-1, `Done. DFS reached ${order.length} node(s): ${order.join(' → ')}.${missed ? ` ${missed} node(s) are not reachable from ${start}.` : ''}`);
}

/* ------------------------------------------------------------------ BFS */

function traceBFS(graph, startOption, steps) {
  const start = pickStart(graph, startOption);
  const f = graphScene(graph, layoutFor(graph, start));
  const dist = new Map(), queue = [], order = [];
  const emit = (line, message) => steps.push({
    line, message, scene: f.scene(),
    aux: [{ title: 'Queue', items: [...queue], mark: 0, hint: 'front is on the left' }, { title: 'Dequeue order', items: [...order] }],
  });
  dist.set(start, 0); f.tg.set(start, '0'); f.ns.set(start, 'frontier'); queue.push(start);
  emit(0, `Breadth-first search from ${start}: visit everything 1 edge away, then 2 edges away, and so on. The queue guarantees that order.`);
  while (queue.length) {
    const u = queue.shift();
    order.push(u); f.ns.set(u, 'current');
    emit(2, `Dequeue ${u} (distance ${dist.get(u)}).`);
    for (const { to: v, edge } of f.adj(u)) {
      const before = f.es.get(edge.id);
      f.es.set(edge.id, 'active');
      emit(3, graph.directed ? `Look at the edge ${u} → ${v}.` : `Look at neighbor ${v} of ${u}.`);
      if (!dist.has(v)) {
        dist.set(v, dist.get(u) + 1); f.tg.set(v, String(dist.get(v)));
        f.ns.set(v, 'frontier'); f.es.set(edge.id, 'tree'); queue.push(v);
        emit(5, `${v} is new: its distance is ${dist.get(u)} + 1 = ${dist.get(v)}. Enqueue it.`);
      } else {
        settle(f, edge.id, before, 'skip');
        emit(6, `${v} already has distance ${dist.get(v)}, so BFS has found a path at least as short. Ignore this edge.`);
      }
    }
    f.ns.set(u, 'done');
    emit(1, `${u} is finished. ${queue.length ? `Next in the queue: ${queue[0]}.` : 'The queue is empty.'}`);
  }
  const missed = graph.nodes.length - order.length;
  emit(-1, `Done. Shortest edge-count distances from ${start}: ${order.map(node => `${node}=${dist.get(node)}`).join(', ')}.${missed ? ` ${missed} node(s) are unreachable.` : ''}`);
}

/* ------------------------------------------------------------------ Dijkstra */

function traceDijkstra(graph, startOption, steps) {
  const start = pickStart(graph, startOption);
  const f = graphScene(graph, layoutFor(graph, start));
  const dist = new Map(graph.nodes.map(node => [node, Infinity]));
  const pred = new Map(), final = new Set();
  let heap = [{ d: 0, v: start }];
  const show = d => (d === Infinity ? '∞' : String(d));
  for (const node of graph.nodes) f.tg.set(node, '∞');
  dist.set(start, 0); f.tg.set(start, '0'); f.ns.set(start, 'frontier');
  const emit = (line, message) => steps.push({
    line, message, scene: f.scene(),
    aux: [
      { title: 'Priority queue (d, node)', items: heap.slice().sort((a, b) => a.d - b.d || compareIds(a.v, b.v)).map(entry => `(${entry.d}, ${entry.v})`), mark: 0, hint: 'smallest d is on the left' },
      { title: 'Distances', items: graph.nodes.map(node => `${node}: ${show(dist.get(node))}`) },
    ],
  });
  emit(0, `Dijkstra from ${start}: always finalize the closest unfinished node, then relax its edges. This is correct because all weights are ≥ 0.`);
  while (heap.length) {
    heap.sort((a, b) => a.d - b.d || compareIds(a.v, b.v));
    const { d, v: u } = heap.shift();
    if (final.has(u)) {
      emit(3, `Pop (${d}, ${u}), but ${u} is already final. This is a stale queue entry, so skip it.`);
      continue;
    }
    final.add(u); f.ns.set(u, 'current');
    emit(2, `Pop the smallest entry (${d}, ${u}). No shorter path to ${u} can exist, so dist[${u}] = ${d} is final.`);
    for (const { to: v, edge } of f.adj(u)) {
      const before = f.es.get(edge.id);
      if (final.has(v)) {
        settle(f, edge.id, before, 'skip');
        emit(4, `${v} is already final, so the edge ${u}–${v} cannot improve anything.`);
        continue;
      }
      const candidate = d + edge.w;
      f.es.set(edge.id, 'active');
      emit(4, `Relax ${u}–${v} (weight ${edge.w}): dist[${u}] + ${edge.w} = ${candidate} versus the current dist[${v}] = ${show(dist.get(v))}.`);
      if (candidate < dist.get(v)) {
        const previous = pred.get(v);
        if (previous) f.es.set(previous, 'skip');
        dist.set(v, candidate); pred.set(v, edge.id);
        f.tg.set(v, String(candidate)); f.ns.set(v, 'frontier'); f.es.set(edge.id, 'tree');
        heap.push({ d: candidate, v });
        emit(6, `${candidate} is better, so dist[${v}] becomes ${candidate} (via ${u}) and (${candidate}, ${v}) joins the queue.`);
      } else {
        settle(f, edge.id, before, 'skip');
        emit(5, `${candidate} is not better than ${show(dist.get(v))}, so nothing changes.`);
      }
    }
    f.ns.set(u, 'done');
    emit(1, `${u} is finished.`);
  }
  emit(-1, `Done. Shortest distances from ${start}: ${graph.nodes.map(node => `${node}=${show(dist.get(node))}`).join(', ')}. Highlighted edges form the shortest-path tree.`);
}

/* ------------------------------------------------------------------ BST */

function parseBstOperations(text) {
  const verbs = { insert: 'insert', add: 'insert', search: 'search', find: 'search', delete: 'delete', remove: 'delete', del: 'delete', inorder: 'inorder', traverse: 'inorder' };
  const ops = [];
  String(text ?? '').split(/\r?\n/).forEach((raw, index) => {
    const line = raw.replace(/#.*/, '').trim();
    if (!line) return;
    const lineNo = index + 1;
    const tokens = line.split(/[\s,]+/).filter(Boolean);
    let verb = 'insert';
    if (/^[A-Za-z]+$/.test(tokens[0])) {
      verb = verbs[tokens[0].toLowerCase()];
      if (!verb) throw new VizError(`Line ${lineNo}: unknown operation "${tokens[0]}". Use insert, search, delete or inorder.`);
      tokens.shift();
      if (verb === 'inorder') {
        if (tokens.length) throw new VizError(`Line ${lineNo}: inorder takes no arguments.`);
        ops.push({ type: 'inorder' });
        return;
      }
      if (!tokens.length) throw new VizError(`Line ${lineNo}: ${verb} needs at least one number.`);
    }
    for (const token of tokens) {
      if (!/^-?\d{1,4}$/.test(token)) throw new VizError(`Line ${lineNo}: "${token}" is not an integer key (up to 4 digits).`);
      ops.push({ type: verb, key: Number(token) });
    }
  });
  if (!ops.length) throw new VizError('Enter some keys, for example "50 30 70", then optional "search 30" or "delete 50" lines.');
  if (ops.length > MAX_BST_OPERATIONS) throw new VizError(`Too many operations: at most ${MAX_BST_OPERATIONS}.`);
  return ops;
}

function traceBST(text, steps) {
  const ops = parseBstOperations(text);
  let uid = 0;
  let root = null;
  const status = new Map(), edgeStatus = new Map(), tags = new Map();
  const make = key => ({ uid: ++uid, key, left: null, right: null });
  const size = (n = root) => (n ? 1 + size(n.left) + size(n.right) : 0);
  const height = (n = root) => (n ? 1 + Math.max(height(n.left), height(n.right)) : 0);
  const reset = () => { status.clear(); edgeStatus.clear(); tags.clear(); };

  function scene() {
    const raw = new Map(), list = [], links = [];
    let col = 0;
    (function walk(n, depth, parent) {
      if (!n) return;
      walk(n.left, depth + 1, n);
      raw.set(n.uid, { c: col++, r: depth });
      list.push(n);
      if (parent) links.push({ child: n, parent });
      walk(n.right, depth + 1, n);
    })(root, 0, null);
    const { positions, width, height: h } = fitGrid(raw);
    return {
      width, height: h,
      nodes: list.map(n => ({ id: `n${n.uid}`, label: String(n.key), x: positions.get(n.uid).x, y: positions.get(n.uid).y, status: status.get(n.uid) || 'idle', tag: tags.get(n.uid) || '' })),
      edges: links.map(({ child, parent }) => ({ id: `b${child.uid}`, from: `n${parent.uid}`, to: `n${child.uid}`, status: edgeStatus.get(child.uid) || 'idle', label: '', directed: false, curve: 0 })),
    };
  }
  const emit = (line, message, extra = []) => steps.push({
    line, message, scene: scene(),
    aux: [{ title: 'Tree', items: [`${size()} node(s)`, `height ${height()}`] }, ...extra],
  });

  // Walks from the root toward `key`, narrating each comparison.
  function walkTo(key, compareLine) {
    let cur = root, parent = null, side = null;
    const path = [];
    while (cur) {
      for (const p of path) status.set(p.uid, 'frontier');
      status.set(cur.uid, 'current');
      const cmp = key === cur.key ? 0 : key < cur.key ? -1 : 1;
      emit(compareLine, `Compare ${key} with ${cur.key}: ${cmp === 0 ? 'they are equal.' : cmp < 0 ? `${key} < ${cur.key}, so go left.` : `${key} > ${cur.key}, so go right.`}`);
      if (cmp === 0) return { found: true, node: cur, parent, side, path };
      path.push(cur); status.set(cur.uid, 'frontier');
      const next = cmp < 0 ? cur.left : cur.right;
      if (next) edgeStatus.set(next.uid, 'tree');
      parent = cur; side = cmp < 0 ? 'left' : 'right'; cur = next;
    }
    return { found: false, node: null, parent, side, path };
  }

  function insert(key) {
    emit(0, `insert(${key}): start at the root and walk down.`);
    if (!root) {
      root = make(key); status.set(root.uid, 'found');
      emit(2, `The tree is empty, so ${key} becomes the root.`);
      return;
    }
    const r = walkTo(key, 1);
    if (r.found) {
      status.set(r.node.uid, 'compare');
      emit(1, `${key} is already in the tree. Keys in this BST are unique, so nothing changes.`);
      return;
    }
    const node = make(key);
    r.parent[r.side] = node;
    status.set(node.uid, 'found'); edgeStatus.set(node.uid, 'tree');
    emit(2, `Reached an empty spot: attach ${key} as the ${r.side} child of ${r.parent.key}.`);
    if (size() > MAX_BST_NODES) throw new VizError(`The tree would exceed ${MAX_BST_NODES} nodes.`);
  }

  function search(key) {
    emit(3, `search(${key}): walk down exactly as insert does.`);
    if (!root) { emit(4, `The tree is empty, so ${key} is not in it.`); return; }
    const r = walkTo(key, 3);
    if (r.found) {
      status.set(r.node.uid, 'found');
      emit(4, `Found ${key} after ${r.path.length + 1} comparison(s).`);
    } else {
      if (r.parent) status.set(r.parent.uid, 'compare');
      emit(4, `Reached an empty spot, so ${key} is not in the tree (${r.path.length} comparison(s)).`);
    }
  }

  function remove(key) {
    emit(5, `delete(${key}): first find the node.`);
    if (!root) { emit(5, `The tree is empty, nothing to delete.`); return; }
    const r = walkTo(key, 5);
    if (!r.found) { emit(5, `${key} is not in the tree, so there is nothing to delete.`); return; }
    const { node, parent, side } = r;
    const replace = child => { if (!parent) root = child; else parent[side] = child; };
    if (!node.left && !node.right) {
      status.set(node.uid, 'removed');
      emit(6, `${key} is a leaf: simply cut it off.`);
      replace(null); reset();
      emit(6, `${key} removed.`);
    } else if (!node.left || !node.right) {
      const child = node.left || node.right;
      status.set(node.uid, 'removed'); edgeStatus.set(child.uid, 'tree');
      emit(7, `${key} has one child (${child.key}): the child takes its place and the order stays valid.`);
      replace(child); reset(); status.set(child.uid, 'found');
      emit(7, `${key} removed; ${child.key} moved up.`);
    } else {
      status.set(node.uid, 'current');
      emit(8, `${key} has two children. Replace it with its inorder successor: the smallest key in its right subtree.`);
      let successor = node.right, successorParent = node;
      reset(); status.set(node.uid, 'current'); status.set(successor.uid, 'compare'); edgeStatus.set(successor.uid, 'tree');
      emit(8, `Step into the right subtree at ${successor.key}.`);
      while (successor.left) {
        successorParent = successor;
        status.set(successor.uid, 'frontier');
        successor = successor.left;
        status.set(successor.uid, 'compare'); edgeStatus.set(successor.uid, 'tree');
        emit(8, `Keep going left: ${successor.key}.`);
      }
      emit(8, `${successor.key} has no left child, so it is the inorder successor.`);
      node.key = successor.key;
      status.set(node.uid, 'found'); status.set(successor.uid, 'removed');
      emit(8, `Copy ${successor.key} into the node that held ${key}. The old successor node is now a duplicate and must go.`);
      if (successorParent === node) node.right = successor.right; else successorParent.left = successor.right;
      reset(); status.set(node.uid, 'found');
      emit(8, `Remove the old ${successor.key} node (it had no left child, so its right subtree moves up). ${key} is gone.`);
    }
  }

  function inorder() {
    const out = [];
    emit(9, 'Inorder traversal: left subtree, then the node, then the right subtree. On a BST this lists the keys in sorted order.');
    (function visit(n) {
      if (!n) return;
      visit(n.left);
      status.set(n.uid, 'current');
      out.push(n.key);
      emit(9, `Visit ${n.key}.`, [{ title: 'Output', items: out.map(String) }]);
      status.set(n.uid, 'done');
      visit(n.right);
    })(root);
    emit(9, out.length ? `Traversal finished: ${out.join(', ')} is sorted.` : 'The tree is empty, so the traversal prints nothing.', [{ title: 'Output', items: out.map(String) }]);
  }

  emit(-1, 'A binary search tree keeps smaller keys to the left and larger keys to the right of every node. Each operation below is animated.');
  for (const op of ops) {
    reset();
    if (op.type === 'insert') insert(op.key);
    else if (op.type === 'search') search(op.key);
    else if (op.type === 'delete') remove(op.key);
    else inorder();
  }
  reset();
  emit(-1, `Done: ${size()} node(s), height ${height()}.`);
}

/* ------------------------------------------------------------------ small-to-large merging */

function traceSmallToLarge(tree, rootOption, steps) {
  const { graph, vals } = tree;
  const root = pickStart(graph, rootOption);
  const children = rootedChildren(graph, root);
  const f = graphScene(graph, fitGrid(tidyGrid(children, root)));
  const sets = new Map();
  let moves = 0;
  const n = graph.nodes.length;
  const sorted = set => [...set].sort((a, b) => a - b);
  for (const node of graph.nodes) f.tg.set(node, `c=${vals.get(node)}`);
  const emit = (line, message) => steps.push({
    line, message, scene: f.scene(),
    aux: [
      { title: 'Live sets', items: [...sets.keys()].sort(compareIds).map(key => `S[${key}] = {${sorted(sets.get(key)).join(', ')}}`) },
      { title: 'Elements moved', items: [`${moves} so far`, `bound n·log₂n ≈ ${Math.round(n * Math.log2(Math.max(2, n)))}`] },
    ],
  });
  emit(-1, `Small-to-large merging on a tree rooted at ${root}. Every node has a color c; we want the number of distinct colors in each subtree. Each node keeps a set, and children's sets are merged into the biggest one.`);
  const solve = u => {
    f.ns.set(u, 'current');
    sets.set(u, new Set([vals.get(u)]));
    emit(1, `Enter ${u}: create S[${u}] = {${vals.get(u)}}, holding only its own color.`);
    for (const c of children.get(u)) {
      f.ns.set(u, 'frontier');
      solve(c);
      f.ns.set(u, 'current'); f.ns.set(c, 'compare');
      emit(2, `Child ${c} is finished. |S[${c}]| = ${sets.get(c).size} and |S[${u}]| = ${sets.get(u).size}. Merge the smaller set into the larger one.`);
      if (sets.get(c).size > sets.get(u).size) {
        const keep = sets.get(c);
        sets.set(c, sets.get(u)); sets.set(u, keep);
        emit(3, `S[${c}] is bigger, so swap the two sets in O(1) by exchanging references. S[${u}] is now the big set and S[${c}] is the small one: nothing was copied.`);
      }
      for (const x of sorted(sets.get(c))) {
        sets.get(u).add(x); moves++;
        emit(4, `Move color ${x} from S[${c}] into S[${u}] (move #${moves}). Only the smaller set is ever copied.`);
      }
      sets.delete(c);
      f.es.set(f.edgeId(u, c), 'tree'); f.ns.set(c, 'done');
      emit(5, `S[${c}] is discarded. S[${u}] now holds ${sets.get(u).size} distinct color(s).`);
    }
    f.ns.set(u, 'done'); f.tg.set(u, `ans=${sets.get(u).size}`);
    emit(6, `All children of ${u} are merged: ${u}'s subtree has ${sets.get(u).size} distinct color(s) (ans[${u}] = ${sets.get(u).size}).`);
  };
  solve(root);
  emit(-1, `Done in ${moves} element move(s). An element only moves when it sits in the smaller set, which means the set it lands in is at least twice as large, so each element moves at most log₂ n times: O(n log n) in total instead of O(n²).`);
}

/* ------------------------------------------------------------------ centroid decomposition */

function traceCentroid(tree, rootOption, steps) {
  const { graph } = tree;
  const base = pickStart(graph, rootOption);
  const f = graphScene(graph, fitGrid(tidyGrid(rootedChildren(graph, base), base)));
  const n = graph.nodes.length;
  const removed = new Set(), level = new Map(), centroidParent = new Map(), found = [];
  const emit = (line, message) => steps.push({
    line, message, scene: f.scene(),
    aux: [{ title: 'Centroids found', items: found.map(c => `${c} (L${level.get(c)})`) }],
  });
  const componentOf = start => {
    const seen = new Set([start]), queue = [start];
    while (queue.length) {
      const u = queue.shift();
      for (const { to } of f.adj(u)) if (!removed.has(to) && !seen.has(to)) { seen.add(to); queue.push(to); }
    }
    return [...seen].sort(compareIds);
  };
  const decompose = (start, lvl, parentCentroid) => {
    const comp = componentOf(start);
    const inComp = new Set(comp);
    for (const edge of graph.edges) if (f.es.get(edge.id) !== 'removed') f.es.set(edge.id, inComp.has(edge.u) && inComp.has(edge.v) ? 'tree' : 'idle');
    for (const u of comp) { f.ns.set(u, 'comp'); f.tg.set(u, ''); }
    emit(0, `Level ${lvl}: work on a component of ${comp.length} node(s)${comp.length === n ? ' (the whole tree)' : ''}.`);

    const r = comp[0];
    const size = new Map(), kids = new Map();
    (function sz(u, p) {
      kids.set(u, []);
      let s = 1;
      for (const { to } of f.adj(u)) if (to !== p && !removed.has(to)) { kids.get(u).push(to); s += sz(to, u); }
      size.set(u, s);
      return s;
    })(r, null);
    for (const u of comp) f.tg.set(u, String(size.get(u)));
    emit(1, `Root the component at ${r} and compute subtree sizes (the number above each node).`);

    const total = comp.length;
    let c = r;
    f.ns.set(c, 'current');
    emit(2, `A centroid is a node whose removal leaves every piece with at most ⌊${total}/2⌋ = ${Math.floor(total / 2)} nodes. Start walking from ${r}.`);
    for (;;) {
      const heavy = kids.get(c).find(kid => size.get(kid) * 2 > total);
      if (!heavy) break;
      f.ns.set(c, 'frontier');
      f.ns.set(heavy, 'current');
      emit(2, `Child ${heavy} has subtree size ${size.get(heavy)} > ${total}/2, so the centroid must be inside it. Move down to ${heavy}.`);
      c = heavy;
    }
    emit(2, `No child of ${c} has a subtree larger than ${total}/2, and the part above it has ${total - size.get(c)} node(s). So ${c} is a centroid.`);

    removed.add(c); level.set(c, lvl); centroidParent.set(c, parentCentroid); found.push(c);
    const pieces = f.adj(c).filter(({ to }) => !removed.has(to)).map(({ to }) => componentOf(to));
    for (const u of comp) { f.ns.set(u, 'idle'); f.tg.set(u, ''); }
    f.ns.set(c, 'centroid'); f.tg.set(c, `L${lvl}`);
    for (const { to } of f.adj(c)) f.es.set(f.edgeId(c, to), 'removed');
    emit(3, pieces.length
      ? `Remove centroid ${c} and label it level ${lvl}. The component splits into ${pieces.length} piece(s) of size ${pieces.map(p => p.length).join(', ')}, all ≤ ${Math.floor(total / 2)}.`
      : `Remove centroid ${c} and label it level ${lvl}. It was a single node, so this branch is finished.`);
    for (const piece of pieces) decompose(piece[0], lvl + 1, c);
  };
  emit(-1, `Centroid decomposition repeatedly removes a centroid, a node that splits a tree into pieces of at most half its size, then recurses on each piece. The result is a "centroid tree" of depth O(log n).`);
  decompose(graph.nodes[0], 0, null);

  // Final scene: the centroid tree itself.
  const cChildren = new Map(graph.nodes.map(node => [node, []]));
  let top = null;
  for (const c of found) { const p = centroidParent.get(c); if (p === null) top = c; else cChildren.get(p).push(c); }
  for (const list of cChildren.values()) list.sort(compareIds);
  const layout = fitGrid(tidyGrid(cChildren, top));
  const depth = Math.max(...found.map(c => level.get(c))) + 1;
  steps.push({
    line: 4,
    message: `Done. The centroid tree has depth ${depth} ≤ ⌊log₂ ${n}⌋ + 1 = ${Math.floor(Math.log2(n)) + 1}. Any path in the original tree passes through at most that many centroids, which is why centroid decomposition solves path queries in O(n log n).`,
    scene: {
      width: layout.width, height: layout.height,
      nodes: graph.nodes.map(id => ({ id, label: id, x: layout.positions.get(id).x, y: layout.positions.get(id).y, status: 'centroid', tag: `L${level.get(id)}` })),
      edges: found.filter(c => centroidParent.get(c) !== null).map(c => ({ id: `c${c}`, from: centroidParent.get(c), to: c, status: 'tree', label: '', directed: false, curve: 0 })),
    },
    aux: [{ title: 'Centroids found', items: found.map(c => `${c} (L${level.get(c)})`) }, { title: 'Centroid parents', items: found.map(c => `${c} → ${centroidParent.get(c) ?? 'root'}`) }],
  });
}

/* ------------------------------------------------------------------ catalog */

const GRAPH_FORMAT = 'One edge per line: "u v". Node names are letters or digits. A line with one name adds an isolated node. # starts a comment.';
const TREE_FORMAT = 'One tree edge per line: "u v" (n nodes need n − 1 edges). Optionally add a line "vals c1 c2 …" with one integer color per node in ascending node order.';

export const ALGORITHMS = [
  {
    id: 'dfs', label: 'Depth-first search', group: 'Graph traversal', kind: 'graph', directedOption: true, startLabel: 'Start node',
    summary: 'Explores as far as possible along each branch before backtracking. Discovery/finish times classify every edge and reveal cycles.',
    time: 'O(V + E)', space: 'O(V)',
    format: GRAPH_FORMAT,
    example: '1 2\n1 3\n2 4\n2 5\n3 6\n5 7\n6 7\n4 5',
    code: [
      'dfs(u):',
      '  visited[u] ← true; time[u] ← ++t',
      '  for each neighbor v of u:',
      '    if v is not visited:',
      '      dfs(v)                 // tree edge',
      '    else: skip               // back / forward / cross edge',
      '  finish[u] ← ++t',
    ],
    legend: legend(['idle', 'current', 'frontier', 'done'], ['tree', 'active', 'back', 'skip'], { frontier: 'On call stack', idle: 'Unvisited', 'edge-tree': 'Tree edge', 'edge-skip': 'Forward / cross edge' }),
  },
  {
    id: 'bfs', label: 'Breadth-first search', group: 'Graph traversal', kind: 'graph', directedOption: true, startLabel: 'Start node',
    summary: 'Visits nodes in order of their edge distance from the start, using a queue. It finds shortest paths in unweighted graphs.',
    time: 'O(V + E)', space: 'O(V)',
    format: GRAPH_FORMAT,
    example: '1 2\n1 3\n2 4\n2 5\n3 6\n5 7\n6 7\n4 5',
    code: [
      'queue ← [start]; dist[start] ← 0',
      'while queue is not empty:',
      '  u ← queue.pop_front()',
      '  for each neighbor v of u:',
      '    if v is not visited:',
      '      dist[v] ← dist[u] + 1; queue.push_back(v)',
      '    else: skip',
    ],
    legend: legend(['idle', 'frontier', 'current', 'done'], ['tree', 'active', 'skip'], { frontier: 'In the queue', idle: 'Undiscovered', 'edge-tree': 'Shortest-path edge' }),
  },
  {
    id: 'dijkstra', label: 'Dijkstra shortest paths', group: 'Graph traversal', kind: 'graph', directedOption: true, weighted: true, startLabel: 'Source node',
    summary: 'Finalizes the closest unfinished node, then relaxes its edges. Works for non-negative weights and builds a shortest-path tree.',
    time: 'O((V + E) log V)', space: 'O(V + E)',
    format: 'One weighted edge per line: "u v w" with w ≥ 0. Labels above nodes are the best distance found so far (∞ = unknown).',
    example: '1 2 7\n1 3 9\n1 6 14\n2 3 10\n2 4 15\n3 4 11\n3 6 2\n4 5 6\n5 6 9',
    code: [
      'dist[*] ← ∞; dist[src] ← 0; pq ← {(0, src)}',
      'while pq is not empty:',
      '  (d, u) ← pq.extract_min()',
      '  if u is already final: continue   // stale entry',
      '  for each edge (u, v, w):',
      '    if dist[u] + w < dist[v]:',
      '      dist[v] ← dist[u] + w; pq.push((dist[v], v))',
    ],
    legend: legend(['idle', 'frontier', 'current', 'done'], ['tree', 'active', 'skip'], { frontier: 'Has a tentative distance', idle: 'Unreached', 'edge-tree': 'Shortest-path edge' }),
  },
  {
    id: 'bst', label: 'Binary search tree', group: 'Trees', kind: 'bst', startLabel: null,
    summary: 'Insert, search and delete keys while the left < node < right ordering is preserved. Deletion shows all three cases, including the inorder successor.',
    time: 'O(h) per operation', space: 'O(n)',
    format: 'Bare numbers insert keys. Other lines: "insert 5 3", "search 3", "delete 5", "inorder". Operations run top to bottom.',
    example: '50 30 70 20 40 60 80\nsearch 60\ninsert 65\ndelete 30\ndelete 50\ninorder',
    code: [
      'insert(k): walk from the root',
      '  k < node.key → left;  k > node.key → right',
      '  empty spot → attach a new node there',
      'search(k): same walk',
      '  k == node.key → found;  empty spot → absent',
      'delete(k): find the node, then',
      '  leaf → remove it',
      '  one child → the child takes its place',
      '  two children → copy the inorder successor, delete that node',
      'inorder(): left, node, right',
    ],
    legend: legend(['idle', 'frontier', 'current', 'compare', 'found', 'removed', 'done'], ['tree'], { frontier: 'Already compared', current: 'Comparing now', compare: 'Successor / last node', found: 'Result / new key', done: 'Visited', 'edge-tree': 'Search path' }),
  },
  {
    id: 'small-to-large', label: 'Small-to-large merging', group: 'Trees', kind: 'tree', startLabel: 'Root node',
    summary: 'Counts distinct colors in every subtree (DSU on tree / set merging). Always copy the smaller set into the larger one so each element moves O(log n) times.',
    time: 'O(n log n) moves', space: 'O(n)',
    format: TREE_FORMAT,
    example: '1 2\n1 3\n2 4\n2 5\n3 6\n3 7\n5 8\n5 9\nvals 1 2 1 3 2 1 3 2 1',
    code: [
      'solve(u):',
      '  S[u] ← { color[u] }',
      '  for each child c of u:',
      '    solve(c); if |S[c]| > |S[u]|: swap(S[u], S[c])',
      '    for x in S[c]: S[u].insert(x)      // move the smaller set',
      '    discard S[c]',
      '  ans[u] ← |S[u]|',
    ],
    legend: legend(['idle', 'current', 'frontier', 'compare', 'done'], ['tree'], { frontier: 'Waiting for a child', compare: 'Child being merged', done: 'Subtree answered', 'edge-tree': 'Already merged' }),
  },
  {
    id: 'centroid', label: 'Centroid decomposition', group: 'Trees', kind: 'tree', startLabel: 'Layout root',
    summary: 'Removes a centroid, a node whose removal leaves pieces of at most half the size, then recurses on every piece. The recursion forms a centroid tree of depth O(log n).',
    time: 'O(n log n)', space: 'O(n)',
    format: 'One tree edge per line: "u v" (n nodes need n − 1 edges). The root only affects how the tree is drawn.',
    example: '1 2\n1 3\n2 4\n2 5\n3 6\n3 7\n5 8\n5 9\n7 10\n10 11\n11 12',
    code: [
      'decompose(component, level):',
      '  root the component anywhere; compute subtree sizes',
      '  walk to the heavy child while size[child] > total / 2  →  centroid c',
      '  label c with this level and delete it from the tree',
      '  for each remaining piece: decompose(piece, level + 1)',
    ],
    legend: legend(['idle', 'comp', 'frontier', 'current', 'centroid'], ['tree', 'removed'], { idle: 'Waiting piece', comp: 'Current component', frontier: 'Walked past', current: 'Candidate', 'edge-tree': 'Edge in component' }),
  },
];

export function getAlgorithm(id) {
  return ALGORITHMS.find(algorithm => algorithm.id === id) || null;
}

export function runAlgorithm(id, input, options = {}) {
  const meta = getAlgorithm(id);
  if (!meta) return { ok: false, error: `Unknown algorithm "${id}".` };
  const steps = [];
  const sink = { push: step => { if (steps.length >= MAX_VIZ_STEPS) throw new StepLimitError(); steps.push(step); } };
  try {
    const start = options.start;
    if (id === 'dfs') traceDFS(parseEdgeList(input, { directed: Boolean(options.directed) }), start, sink);
    else if (id === 'bfs') traceBFS(parseEdgeList(input, { directed: Boolean(options.directed) }), start, sink);
    else if (id === 'dijkstra') traceDijkstra(parseEdgeList(input, { directed: Boolean(options.directed), weighted: true }), start, sink);
    else if (id === 'bst') traceBST(input, sink);
    else if (id === 'small-to-large') traceSmallToLarge(parseTreeInput(input), start, sink);
    else traceCentroid(parseTreeInput(input), start, sink);
  } catch (error) {
    if (error instanceof VizError) return { ok: false, error: error.message };
    if (error instanceof StepLimitError) return { ok: false, error: `This input produces more than ${MAX_VIZ_STEPS} steps. Try a smaller input.` };
    throw error;
  }
  return {
    ok: true,
    trace: {
      id: meta.id, title: meta.label, code: meta.code, legend: meta.legend, steps,
      width: Math.max(...steps.map(step => step.scene.width)),
      height: Math.max(...steps.map(step => step.scene.height)),
    },
  };
}
