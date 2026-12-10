import { makeElement, MAX_ELEMENTS } from './whiteboard.js';

export const MAX_GRAPH_NODES = 250;
export const MAX_GRAPH_EDGES = 600;

export const defaultGraphOptions = {
  mode: 'undirected',
  firstLineHeader: false,
  zeroIndexed: false,
  showLabels: true,
  sourceId: '1',
  sinkId: '6',
  nodeRadius: 22,
  edgeLength: 130,
};

export const GRAPH_PRESETS = {
  undirected: {
    mode: 'undirected',
    firstLineHeader: false,
    zeroIndexed: false,
    sourceId: '1',
    sinkId: '6',
    input: '1 2\n1 3\n2 4\n2 5\n3 6\n4 5\n5 6\n7',
  },
  weighted: {
    mode: 'undirected',
    firstLineHeader: false,
    zeroIndexed: false,
    sourceId: '1',
    sinkId: '6',
    input: '1 2 4\n1 3 2\n2 3 5\n2 4 10\n3 5 3\n4 5 4\n4 6 11\n5 6 7',
  },
  directed: {
    mode: 'directed',
    firstLineHeader: false,
    zeroIndexed: false,
    sourceId: '1',
    sinkId: '6',
    input: '1 2\n2 3\n3 1\n2 4\n4 5\n5 4\n5 6\n6 6',
  },
  flow: {
    mode: 'flow',
    firstLineHeader: false,
    zeroIndexed: false,
    sourceId: '1',
    sinkId: '6',
    input: '1 2 10/10\n1 3 5/8\n2 3 2/4\n2 4 8/9\n3 5 7/7\n4 5 0/6\n4 6 8/10\n5 6 7/10',
  },
  tree: {
    mode: 'undirected',
    firstLineHeader: true,
    zeroIndexed: false,
    sourceId: '1',
    sinkId: '7',
    input: '7 6\n1 2\n1 3\n2 4\n2 5\n3 6\n3 7',
  },
};

const FLOW_PAIR_RE = /^([+-]?\d+(?:\.\d+)?)\/([+-]?\d+(?:\.\d+)?)$/;
const NUMBER_RE = /^[+-]?\d+(?:\.\d+)?$/;

function formatFlowNumber(value) {
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(4)));
}

function parseFlowWeight(raw) {
  const pair = FLOW_PAIR_RE.exec(raw);
  if (pair) {
    const flow = Number(pair[1]);
    const capacity = Number(pair[2]);
    let reason = null;
    if (!Number.isFinite(flow) || !Number.isFinite(capacity)) reason = 'syntax';
    else if (capacity < 0) reason = 'negative_capacity';
    else if (flow < 0) reason = 'negative_flow';
    else if (flow > capacity) reason = 'overflow';
    return {
      valid: reason === null,
      reason,
      flow,
      capacity,
      label: `${pair[1]}/${pair[2]}`,
    };
  }
  if (NUMBER_RE.test(raw)) {
    const capacity = Number(raw);
    const reason = !Number.isFinite(capacity) ? 'syntax' : capacity < 0 ? 'negative_capacity' : null;
    return {
      valid: reason === null,
      reason,
      flow: 0,
      capacity,
      label: `0/${raw}`,
    };
  }
  return { valid: false, reason: 'syntax', flow: null, capacity: null, label: raw };
}

export function parseGraphInput(text, options = {}) {
  const opts = { ...defaultGraphOptions, ...options };
  const mode = ['undirected', 'directed', 'flow'].includes(opts.mode) ? opts.mode : 'undirected';
  const nodeMap = new Map();
  const rawEdges = [];
  const issues = [];
  let declaredCount = null;
  let declaredEdges = null;

  const ensureNode = id => {
    if (nodeMap.has(id)) return true;
    if (nodeMap.size >= MAX_GRAPH_NODES) return false;
    nodeMap.set(id, { id });
    return true;
  };

  const lines = String(text || '').split(/\r?\n/);
  let sawHeader = false;

  for (let index = 0; index < lines.length; index++) {
    const lineNumber = index + 1;
    const trimmed = lines[index].trim();
    if (!trimmed) continue;
    const tokens = trimmed.split(/\s+/);

    if (opts.firstLineHeader && !sawHeader) {
      sawHeader = true;
      const n = Number(tokens[0]);
      const m = tokens.length > 1 ? Number(tokens[1]) : null;
      if (
        tokens.length <= 2 &&
        Number.isInteger(n) &&
        n >= 0 &&
        n <= MAX_GRAPH_NODES &&
        (m === null || (Number.isInteger(m) && m >= 0 && m <= MAX_GRAPH_EDGES))
      ) {
        declaredCount = n;
        declaredEdges = m;
        const start = opts.zeroIndexed ? 0 : 1;
        for (let v = 0; v < n; v++) ensureNode(String(start + v));
        continue;
      }
      issues.push({ line: lineNumber, message: `Header must be "N" or "N M" (0-${MAX_GRAPH_NODES} nodes).` });
      continue;
    }

    if (tokens.length > 3) {
      issues.push({
        line: lineNumber,
        message: mode === 'flow' ? 'Expected "u v", "u v cap", or "u v flow/cap".' : 'Expected "u", "u v", or "u v w".',
      });
      continue;
    }

    const u = tokens[0];
    if (!ensureNode(u)) {
      issues.push({ line: lineNumber, message: `Node limit (${MAX_GRAPH_NODES}) reached.` });
      continue;
    }
    if (tokens.length === 1) continue;

    const v = tokens[1];
    if (!ensureNode(v)) {
      issues.push({ line: lineNumber, message: `Node limit (${MAX_GRAPH_NODES}) reached.` });
      continue;
    }
    if (rawEdges.length >= MAX_GRAPH_EDGES) {
      issues.push({ line: lineNumber, message: `Edge limit (${MAX_GRAPH_EDGES}) reached.` });
      continue;
    }

    let weight = '';
    let flow = null;
    let capacity = null;
    let flowInvalid = false;

    if (tokens.length === 3) {
      if (mode === 'flow') {
        const parsed = parseFlowWeight(tokens[2]);
        weight = parsed.label;
        flow = parsed.flow;
        capacity = parsed.capacity;
        flowInvalid = !parsed.valid;
        if (!parsed.valid) {
          const message = parsed.reason === 'overflow'
            ? `Flow (${parsed.flow}) exceeds capacity (${parsed.capacity}).`
            : parsed.reason === 'negative_flow'
              ? `Flow cannot be negative (${parsed.flow}).`
              : parsed.reason === 'negative_capacity'
                ? `Capacity cannot be negative (${parsed.capacity}).`
                : 'Flow values must be "cap" or "flow/cap".';
          issues.push({ line: lineNumber, message });
        }
      } else {
        weight = tokens[2];
      }
    }

    rawEdges.push({
      id: `e-${lineNumber}-${rawEdges.length}`,
      source: u,
      target: v,
      weight,
      flow,
      capacity,
      flowInvalid,
      line: lineNumber,
      isSelfLoop: u === v,
    });
  }

  const pairBuckets = new Map();
  const loopBuckets = new Map();
  for (const edge of rawEdges) {
    if (edge.isSelfLoop) {
      const list = loopBuckets.get(edge.source) || [];
      list.push(edge);
      loopBuckets.set(edge.source, list);
    } else {
      const key = edge.source < edge.target ? `${edge.source}\0${edge.target}` : `${edge.target}\0${edge.source}`;
      const list = pairBuckets.get(key) || [];
      list.push(edge);
      pairBuckets.set(key, list);
    }
  }

  const edges = rawEdges.map(edge => {
    if (edge.isSelfLoop) {
      const bucket = loopBuckets.get(edge.source);
      return { ...edge, pairIndex: bucket.indexOf(edge), pairCount: bucket.length };
    }
    const key = edge.source < edge.target ? `${edge.source}\0${edge.target}` : `${edge.target}\0${edge.source}`;
    const bucket = pairBuckets.get(key);
    return { ...edge, pairIndex: bucket.indexOf(edge), pairCount: bucket.length };
  });

  if (declaredEdges !== null && rawEdges.length !== declaredEdges) {
    issues.push({
      line: 1,
      message: `Header declares ${declaredEdges} edge${declaredEdges === 1 ? '' : 's'}, but ${rawEdges.length} ${rawEdges.length === 1 ? 'was' : 'were'} found.`,
    });
  }

  let flowSummary = null;
  if (mode === 'flow') {
    const EPS = 1e-9;
    const inflow = new Map();
    const outflow = new Map();
    let hasFlowEdges = false;
    for (const edge of edges) {
      if (edge.flow === null || !Number.isFinite(edge.flow)) continue;
      hasFlowEdges = true;
      outflow.set(edge.source, (outflow.get(edge.source) || 0) + edge.flow);
      inflow.set(edge.target, (inflow.get(edge.target) || 0) + edge.flow);
    }

    const unbalancedNodes = [];
    if (opts.sourceId && opts.sinkId && opts.sourceId === opts.sinkId) {
      issues.push({ line: null, message: `Source and sink cannot be the same node (${opts.sourceId}).` });
    }
    if (hasFlowEdges) {
      for (const node of nodeMap.values()) {
        if (node.id === opts.sourceId || node.id === opts.sinkId) continue;
        const inVal = inflow.get(node.id) || 0;
        const outVal = outflow.get(node.id) || 0;
        if (Math.abs(inVal - outVal) > EPS) {
          unbalancedNodes.push(node.id);
          issues.push({
            line: null,
            message: `Node ${node.id} breaks flow conservation (in ${formatFlowNumber(inVal)}, out ${formatFlowNumber(outVal)}).`,
          });
        }
      }
    }

    const hasSource = Boolean(opts.sourceId && nodeMap.has(opts.sourceId));
    const hasSink = Boolean(opts.sinkId && nodeMap.has(opts.sinkId));
    const sourceNet = hasSource ? (outflow.get(opts.sourceId) || 0) - (inflow.get(opts.sourceId) || 0) : null;
    const sinkNet = hasSink ? (inflow.get(opts.sinkId) || 0) - (outflow.get(opts.sinkId) || 0) : null;
    if (hasFlowEdges && sourceNet !== null && sinkNet !== null && opts.sourceId !== opts.sinkId && Math.abs(sourceNet - sinkNet) > EPS) {
      issues.push({
        line: null,
        message: `Source net outflow (${formatFlowNumber(sourceNet)}) differs from sink net inflow (${formatFlowNumber(sinkNet)}).`,
      });
    }

    flowSummary = {
      valid: issues.length === 0,
      netFlow: sourceNet !== null ? Number(formatFlowNumber(sourceNet)) : null,
      unbalancedNodes,
    };
  }

  return { nodes: [...nodeMap.values()], edges, issues, declaredCount, declaredEdges, flowSummary };
}

export function syncLayoutNodes(previousMap, nodes) {
  const next = new Map();
  const count = Math.max(1, nodes.length);
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  nodes.forEach((node, index) => {
    const existing = previousMap?.get(node.id);
    if (existing) {
      next.set(node.id, existing);
      return;
    }
    const radius = 55 + Math.sqrt(index + 1) * (42 + Math.min(30, count * 1.2));
    const angle = index * goldenAngle;
    next.set(node.id, {
      id: node.id,
      x: Math.cos(angle) * radius,
      y: Math.sin(angle) * radius,
      vx: 0,
      vy: 0,
      pinned: false,
    });
  });
  return next;
}

// Shortest-path distances set the ideal geometric distance between each pair.
// Lay components out independently so disconnected vertices do not converge on one center.
export function arrangeGraph(parsed, layout, options = {}) {
  const { edgeLength, nodeRadius, mode, sourceId } = { ...defaultGraphOptions, ...options };
  const spacing = Math.max(edgeLength, nodeRadius * 3);
  const neighbors = new Map(parsed.nodes.map(({ id }) => [id, new Set()]));
  for (const { source, target } of parsed.edges) {
    if (source === target) continue;
    neighbors.get(source).add(target);
    neighbors.get(target).add(source);
  }
  function traverse(root) {
    const ids = [root], depths = new Map([[root, 0]]);
    for (let i = 0; i < ids.length; i++) {
      for (const next of neighbors.get(ids[i])) {
        if (depths.has(next)) continue;
        depths.set(next, depths.get(ids[i]) + 1);
        ids.push(next);
      }
    }
    return { ids, depths };
  }
  const visited = new Set(), boxes = [];
  for (const { id } of parsed.nodes) {
    if (visited.has(id)) continue;
    const component = traverse(id).ids;
    for (const member of component) visited.add(member);
    const root = mode === 'flow' && component.includes(sourceId) ? sourceId :
      component.reduce((best, next) => neighbors.get(next).size > neighbors.get(best).size ? next : best);
    const { ids, depths } = traverse(root);
    // Give each BFS branch a contiguous angular sector, including its descendants.
    const children = new Map(ids.map(key => [key, []]));
    for (const key of ids.slice(1)) {
      const parent = [...neighbors.get(key)].find(n => depths.get(n) === depths.get(key) - 1);
      children.get(parent).push(key);
    }
    const leaves = new Map();
    for (const key of [...ids].reverse()) {
      leaves.set(key, Math.max(1, children.get(key).reduce((sum, child) => sum + leaves.get(child), 0)));
    }
    const points = new Map();
    function seed(key, start, span) {
      const angle = start + span / 2;
      const radius = spacing * depths.get(key);
      points.set(key, { x: radius * Math.cos(angle), y: radius * Math.sin(angle) });
      for (const child of children.get(key)) {
        const arc = span * leaves.get(child) / leaves.get(key);
        seed(child, start, arc);
        start += arc;
      }
    }
    seed(root, -Math.PI, 2 * Math.PI);
    const positions = ids.map(key => points.get(key));
    const cycle = ids.length >= 3 && ids.every(key => neighbors.get(key).size === 2);
    if (cycle) {
      // Walking around a simple cycle avoids folding its two BFS branches onto a line.
      const radius = spacing / (2 * Math.sin(Math.PI / ids.length));
      let prev = null, key = root;
      for (let i = 0; i < ids.length; i++) {
        const angle = i * 2 * Math.PI / ids.length;
        const point = points.get(key);
        point.x = radius * Math.cos(angle);
        point.y = radius * Math.sin(angle);
        const next = [...neighbors.get(key)].find(n => n !== prev);
        prev = key;
        key = next;
      }
    }
    const distances = cycle ? [] : ids.map(key => {
      const row = traverse(key).depths;
      return ids.map(other => row.get(other));
    });
    // Stress majorization: near neighbors exert more influence than distant vertices.
    for (let iter = 0; !cycle && iter < 36 && ids.length > 1; iter++) {
      const next = positions.map((a, i) => {
        let x = 0, y = 0, sum = 0;
        for (let j = 0; j < positions.length; j++) {
          if (i === j) continue;
          const b = positions[j], hops = distances[i][j];
          const dx = a.x - b.x, dy = a.y - b.y;
          const scale = spacing * hops / Math.max(0.001, Math.hypot(dx, dy));
          const weight = 1 / (hops * hops);
          x += weight * (b.x + dx * scale);
          y += weight * (b.y + dy * scale);
          sum += weight;
        }
        return { x: (a.x + x / sum) / 2, y: (a.y + y / sum) / 2 };
      });
      positions.splice(0, positions.length, ...next);
    }
    // Make room for the actual circles, including when live physics is paused.
    const clearance = nodeRadius * 2 + 12;
    for (let pass = 0; pass < 16; pass++) {
      let worst = 0;
      for (let i = 0; i < positions.length; i++) {
        for (let j = i + 1; j < positions.length; j++) {
          const a = positions[i], b = positions[j];
          const dx = b.x - a.x, dy = b.y - a.y;
          const length = Math.hypot(dx, dy);
          if (length >= clearance) continue;
          const gap = clearance - length;
          worst = Math.max(worst, gap);
          const x = (length ? dx / length : 1) * gap / 2;
          const y = (length ? dy / length : 0) * gap / 2;
          a.x -= x; a.y -= y; b.x += x; b.y += y;
        }
      }
      if (worst < 0.5) break;
    }
    const xs = positions.map(p => p.x), ys = positions.map(p => p.y);
    const left = Math.min(...xs), top = Math.min(...ys);
    boxes.push({ ids, positions, left, top, width: Math.max(...xs) - left + spacing, height: Math.max(...ys) - top + spacing });
  }
  const rowLimit = Math.sqrt(boxes.reduce((area, b) => area + b.width * b.height, 0) * 1.6);
  let x = 0, y = 0, rowHeight = 0;
  for (const box of boxes) {
    if (x && x + box.width > rowLimit) { x = 0; y += rowHeight; rowHeight = 0; }
    let originX = x - box.left, originY = y - box.top;
    const pin = box.ids.findIndex(id => layout.get(id).pinned);
    if (pin >= 0) {
      const fixed = layout.get(box.ids[pin]);
      originX = fixed.x - box.positions[pin].x;
      originY = fixed.y - box.positions[pin].y;
    }
    box.ids.forEach((id, i) => {
      const node = layout.get(id);
      if (node.pinned) return;
      node.x = node.anchorX = originX + box.positions[i].x;
      node.y = node.anchorY = originY + box.positions[i].y;
      node.vx = node.vy = 0;
    });
    x += box.width;
    rowHeight = Math.max(rowHeight, box.height);
  }
  return layout;
}

export function stepForceLayout(layoutMap, edges, params = {}) {
  const {
    edgeLength = 130,
    nodeRadius = 22,
    gravity = 0.018,
    repulsion = 2100,
    spring = 0.024,
    damping = 0.86,
    dt = 1,
    activeDragId = null,
  } = params;

  const list = [...layoutMap.values()];
  if (!list.length) return { energy: 0, settled: true };

  const stepScale = Math.max(0.1, Math.min(2, dt));
  const forces = new Map(list.map(node => [node.id, {
    fx: node.anchorX === undefined ? -gravity * node.x : 0.09 * (node.anchorX - node.x),
    fy: node.anchorY === undefined ? -gravity * node.y : 0.09 * (node.anchorY - node.y),
  }]));

  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    const fa = forces.get(a.id);
    for (let j = i + 1; j < list.length; j++) {
      const b = list[j];
      const fb = forces.get(b.id);
      let dx = b.x - a.x;
      let dy = b.y - a.y;
      let distSq = dx * dx + dy * dy;
      if (distSq < 1) {
        const angle = (i * 1.7 + j * 2.3) % (Math.PI * 2);
        dx = Math.cos(angle);
        dy = Math.sin(angle);
        distSq = 1;
      }
      const clampedSq = Math.max(distSq, 16);
      const dist = Math.sqrt(clampedSq);
      const mag = repulsion / clampedSq + Math.max(0, 2 * nodeRadius + 12 - dist) * 0.5;
      const fx = (dx / dist) * mag;
      const fy = (dy / dist) * mag;
      fa.fx -= fx;
      fa.fy -= fy;
      fb.fx += fx;
      fb.fy += fy;
    }
  }

  for (const edge of edges) {
    if (edge.source === edge.target) continue;
    const a = layoutMap.get(edge.source);
    const b = layoutMap.get(edge.target);
    if (!a || !b) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dist = Math.max(Math.hypot(dx, dy), 0.01);
    const mag = spring * (dist - edgeLength);
    const fx = (dx / dist) * mag;
    const fy = (dy / dist) * mag;
    forces.get(a.id).fx += fx;
    forces.get(a.id).fy += fy;
    forces.get(b.id).fx -= fx;
    forces.get(b.id).fy -= fy;
  }

  let energy = 0;
  const maxStep = 8 * stepScale;
  const frameDamping = Math.pow(damping, stepScale);
  for (const node of list) {
    if (node.pinned || node.id === activeDragId) {
      node.vx = 0;
      node.vy = 0;
      continue;
    }
    const { fx, fy } = forces.get(node.id);
    node.vx = (node.vx + fx * stepScale) * frameDamping;
    node.vy = (node.vy + fy * stepScale) * frameDamping;
    const speed = Math.hypot(node.vx, node.vy);
    if (speed > maxStep) {
      node.vx = (node.vx / speed) * maxStep;
      node.vy = (node.vy / speed) * maxStep;
    }
    node.x += node.vx * stepScale;
    node.y += node.vy * stepScale;
    energy += node.vx * node.vx + node.vy * node.vy;
  }

  return { energy, settled: energy < 0.008 };
}

export function arrangeAsTree(parsed, layoutMap, options = {}) {
  const opts = { ...defaultGraphOptions, ...options };
  const nodes = parsed.nodes || [];
  const edges = parsed.edges || [];
  if (!nodes.length) return layoutMap;

  const adj = new Map(nodes.map(n => [n.id, []]));
  const inDegree = new Map(nodes.map(n => [n.id, 0]));
  for (const edge of edges) {
    if (edge.source === edge.target) continue;
    adj.get(edge.source)?.push(edge.target);
    inDegree.set(edge.target, (inDegree.get(edge.target) || 0) + 1);
    if (opts.mode === 'undirected') {
      adj.get(edge.target)?.push(edge.source);
    }
  }

  const roots = [];
  if (opts.mode === 'flow' && opts.sourceId && adj.has(opts.sourceId)) roots.push(opts.sourceId);
  for (const node of nodes) {
    if ((inDegree.get(node.id) || 0) === 0 && !roots.includes(node.id)) roots.push(node.id);
  }
  for (const node of nodes) {
    if (!roots.includes(node.id)) roots.push(node.id);
  }

  const visited = new Set();
  const children = new Map(nodes.map(n => [n.id, []]));
  const treeRoots = [];

  for (const start of roots) {
    if (visited.has(start)) continue;
    visited.add(start);
    treeRoots.push(start);
    const queue = [start];
    while (queue.length) {
      const curr = queue.shift();
      for (const next of adj.get(curr) || []) {
        if (visited.has(next)) continue;
        visited.add(next);
        children.get(curr).push(next);
        queue.push(next);
      }
    }
  }

  const widths = new Map();
  const computeWidth = id => {
    const kids = children.get(id) || [];
    if (!kids.length) {
      widths.set(id, 1);
      return 1;
    }
    const total = kids.reduce((sum, kid) => sum + computeWidth(kid), 0);
    widths.set(id, total);
    return total;
  };
  for (const root of treeRoots) computeWidth(root);

  const unitX = Math.max(opts.nodeRadius * 3.1, 74);
  const levelY = Math.max(85, opts.edgeLength * 0.78);
  const totalUnits = treeRoots.reduce((sum, r) => sum + (widths.get(r) || 1), 0) + Math.max(0, treeRoots.length - 1) * 0.5;
  let maxDepth = 0;

  const place = (id, depth, leftUnit) => {
    maxDepth = Math.max(maxDepth, depth);
    const w = widths.get(id) || 1;
    const pos = layoutMap.get(id) || { id, x: 0, y: 0, vx: 0, vy: 0, pinned: false };
    pos.x = (leftUnit + w / 2 - totalUnits / 2) * unitX;
    pos.y = depth * levelY;
    pos.vx = 0;
    pos.vy = 0;
    layoutMap.set(id, pos);
    let cursor = leftUnit;
    for (const kid of children.get(id) || []) {
      const kw = widths.get(kid) || 1;
      place(kid, depth + 1, cursor);
      cursor += kw;
    }
  };

  let cursor = 0;
  for (const root of treeRoots) {
    place(root, 0, cursor);
    cursor += (widths.get(root) || 1) + 0.5;
  }

  const yOffset = (maxDepth * levelY) / 2;
  for (const node of nodes) {
    const pos = layoutMap.get(node.id);
    if (pos) { pos.y -= yOffset; pos.anchorX = pos.x; pos.anchorY = pos.y; }
  }

  return layoutMap;
}

export function edgeGeometry(edge, sourcePos, targetPos, nodeRadius = 22) {
  if (edge.isSelfLoop) {
    const baseAngle = -Math.PI / 2 + (edge.pairIndex - (edge.pairCount - 1) / 2) * 0.85;
    const spread = 0.42;
    const a1 = baseAngle - spread;
    const a2 = baseAngle + spread;
    const sx = sourcePos.x + Math.cos(a1) * nodeRadius;
    const sy = sourcePos.y + Math.sin(a1) * nodeRadius;
    const ex = sourcePos.x + Math.cos(a2) * (nodeRadius + 2);
    const ey = sourcePos.y + Math.sin(a2) * (nodeRadius + 2);
    const loopR = nodeRadius + 38 + edge.pairIndex * 14;
    const c1x = sourcePos.x + Math.cos(a1) * loopR;
    const c1y = sourcePos.y + Math.sin(a1) * loopR;
    const c2x = sourcePos.x + Math.cos(a2) * loopR;
    const c2y = sourcePos.y + Math.sin(a2) * loopR;
    const lx = sourcePos.x + Math.cos(baseAngle) * (loopR * 0.82);
    const ly = sourcePos.y + Math.sin(baseAngle) * (loopR * 0.82);
    const tx = ex - c2x;
    const ty = ey - c2y;
    return {
      path: `M ${sx.toFixed(2)} ${sy.toFixed(2)} C ${c1x.toFixed(2)} ${c1y.toFixed(2)}, ${c2x.toFixed(2)} ${c2y.toFixed(2)}, ${ex.toFixed(2)} ${ey.toFixed(2)}`,
      labelPos: { x: lx, y: ly },
      endPos: { x: ex, y: ey },
      endAngle: Math.atan2(ty, tx),
    };
  }

  const dx = targetPos.x - sourcePos.x;
  const dy = targetPos.y - sourcePos.y;
  const dist = Math.hypot(dx, dy) || 1;
  const ux = dx / dist;
  const uy = dy / dist;

  // Canonical normal keeps opposing edges (u->v and v->u) bowing to opposite sides.
  const flip = edge.source < edge.target ? 1 : -1;
  const nx = -uy * flip;
  const ny = ux * flip;
  const curve = edge.pairCount > 1 ? (edge.pairIndex - (edge.pairCount - 1) / 2) * 38 : 0;

  if (Math.abs(curve) < 0.01) {
    const pad = Math.min(nodeRadius, dist * 0.45);
    const sx = sourcePos.x + ux * pad;
    const sy = sourcePos.y + uy * pad;
    const ex = targetPos.x - ux * (pad + 1);
    const ey = targetPos.y - uy * (pad + 1);
    return {
      path: `M ${sx.toFixed(2)} ${sy.toFixed(2)} L ${ex.toFixed(2)} ${ey.toFixed(2)}`,
      labelPos: { x: (sx + ex) / 2, y: (sy + ey) / 2 },
      endPos: { x: ex, y: ey },
      endAngle: Math.atan2(dy, dx),
    };
  }

  const cx = (sourcePos.x + targetPos.x) / 2 + nx * curve;
  const cy = (sourcePos.y + targetPos.y) / 2 + ny * curve;
  const sdx = cx - sourcePos.x;
  const sdy = cy - sourcePos.y;
  const sLen = Math.hypot(sdx, sdy) || 1;
  const edx = targetPos.x - cx;
  const edy = targetPos.y - cy;
  const eLen = Math.hypot(edx, edy) || 1;

  const pad = Math.min(nodeRadius, dist * 0.42);
  const sx = sourcePos.x + (sdx / sLen) * pad;
  const sy = sourcePos.y + (sdy / sLen) * pad;
  const ex = targetPos.x - (edx / eLen) * (pad + 1);
  const ey = targetPos.y - (edy / eLen) * (pad + 1);
  const lx = 0.25 * sx + 0.5 * cx + 0.25 * ex;
  const ly = 0.25 * sy + 0.5 * cy + 0.25 * ey;

  return {
    path: `M ${sx.toFixed(2)} ${sy.toFixed(2)} Q ${cx.toFixed(2)} ${cy.toFixed(2)}, ${ex.toFixed(2)} ${ey.toFixed(2)}`,
    labelPos: { x: lx, y: ly },
    endPos: { x: ex, y: ey },
    endAngle: Math.atan2(edy, edx),
  };
}

export function graphArrowPoints(tip, angle, size = 10) {
  const spread = Math.PI / 6;
  const x1 = tip.x - size * Math.cos(angle - spread);
  const y1 = tip.y - size * Math.sin(angle - spread);
  const x2 = tip.x - size * Math.cos(angle + spread);
  const y2 = tip.y - size * Math.sin(angle + spread);
  return `${x1.toFixed(2)},${y1.toFixed(2)} ${tip.x.toFixed(2)},${tip.y.toFixed(2)} ${x2.toFixed(2)},${y2.toFixed(2)}`;
}

export function edgeVisualState(edge, mode) {
  if (mode !== 'flow') return 'normal';
  if (edge.flowInvalid) return 'invalid';
  if (edge.capacity === null) return 'normal';
  if (edge.capacity === 0 || (edge.flow !== null && edge.flow >= edge.capacity)) return 'saturated';
  if (edge.flow === 0) return 'zero';
  return 'active';
}

export function graphBounds(nodes, layoutMap, padding = 64) {
  if (!nodes.length) return { x: -240, y: -160, width: 480, height: 320 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const node of nodes) {
    const pos = layoutMap.get(node.id);
    if (!pos) continue;
    minX = Math.min(minX, pos.x);
    minY = Math.min(minY, pos.y);
    maxX = Math.max(maxX, pos.x);
    maxY = Math.max(maxY, pos.y);
  }
  if (!Number.isFinite(minX)) return { x: -240, y: -160, width: 480, height: 320 };
  return {
    x: minX - padding,
    y: minY - padding,
    width: Math.max(160, maxX - minX + padding * 2),
    height: Math.max(160, maxY - minY + padding * 2),
  };
}

const escapeXml = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);

export function serializeGraphSvg(parsed, layoutMap, options = {}, palette = {}) {
  const opts = { ...defaultGraphOptions, ...options };
  const colors = {
    background: '#111923',
    nodeFill: '#171a21',
    nodeStroke: '#3b82f6',
    nodeText: '#e8e9ed',
    edgeStroke: '#8291a8',
    saturatedStroke: '#b2ee78',
    invalidStroke: '#f39191',
    zeroStroke: '#596375',
    sourceStroke: '#b2ee78',
    sinkStroke: '#b7a0ed',
    unbalancedStroke: '#e3b77f',
    labelBg: '#13171e',
    labelText: '#e8e9ed',
    ...palette,
  };

  const r = opts.nodeRadius;
  const bounds = graphBounds(parsed.nodes, layoutMap, r + 48);
  const directed = opts.mode === 'directed' || opts.mode === 'flow';

  const edgeSvg = parsed.edges.map(edge => {
    const s = layoutMap.get(edge.source);
    const t = layoutMap.get(edge.target);
    if (!s || !t) return '';
    const geom = edgeGeometry(edge, s, t, r);
    const state = edgeVisualState(edge, opts.mode);
    const stroke = state === 'invalid' ? colors.invalidStroke : state === 'saturated' ? colors.saturatedStroke : state === 'zero' ? colors.zeroStroke : colors.edgeStroke;
    const dash = state === 'zero' ? ' stroke-dasharray="5 4"' : '';
    const strokeWidth = state === 'saturated' || state === 'invalid' ? 2.6 : 2;
    const arrow = directed ? `<polyline points="${graphArrowPoints(geom.endPos, geom.endAngle, 10)}" fill="none" stroke="${escapeXml(stroke)}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round"/>` : '';
    const label = opts.showLabels && edge.weight
      ? `<g><rect x="${(geom.labelPos.x - Math.max(16, edge.weight.length * 4.5 + 8)).toFixed(2)}" y="${(geom.labelPos.y - 10).toFixed(2)}" width="${(Math.max(32, edge.weight.length * 9 + 16)).toFixed(2)}" height="20" rx="4" fill="${escapeXml(colors.labelBg)}" stroke="${escapeXml(stroke)}" stroke-width="1"/><text x="${geom.labelPos.x.toFixed(2)}" y="${(geom.labelPos.y + 4).toFixed(2)}" text-anchor="middle" font-family="monospace" font-size="11" fill="${escapeXml(colors.labelText)}">${escapeXml(edge.weight)}</text></g>`
      : '';
    return `<path d="${geom.path}" fill="none" stroke="${escapeXml(stroke)}" stroke-width="${strokeWidth}"${dash} stroke-linecap="round"/>${arrow}${label}`;
  }).join('');

  const unbalanced = new Set(parsed.flowSummary?.unbalancedNodes || []);
  const nodeSvg = parsed.nodes.map(node => {
    const pos = layoutMap.get(node.id);
    if (!pos) return '';
    const isSource = opts.mode === 'flow' && node.id === opts.sourceId;
    const isSink = opts.mode === 'flow' && node.id === opts.sinkId;
    const isUnbalanced = opts.mode === 'flow' && unbalanced.has(node.id);
    const stroke = isSource ? colors.sourceStroke : isSink ? colors.sinkStroke : isUnbalanced ? colors.unbalancedStroke : colors.nodeStroke;
    const dash = isUnbalanced && !isSource && !isSink ? ' stroke-dasharray="4 3"' : '';
    const fontSize = node.id.length > 3 ? 11 : 14;
    return `<g><circle cx="${pos.x.toFixed(2)}" cy="${pos.y.toFixed(2)}" r="${r}" fill="${escapeXml(colors.nodeFill)}" stroke="${escapeXml(stroke)}" stroke-width="2.2"${dash}/><text x="${pos.x.toFixed(2)}" y="${(pos.y + fontSize * 0.35).toFixed(2)}" text-anchor="middle" font-family="monospace" font-weight="600" font-size="${fontSize}" fill="${escapeXml(colors.nodeText)}">${escapeXml(node.id)}</text></g>`;
  }).join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(bounds.width)}" height="${Math.ceil(bounds.height)}" viewBox="${bounds.x.toFixed(2)} ${bounds.y.toFixed(2)} ${bounds.width.toFixed(2)} ${bounds.height.toFixed(2)}"><rect x="${bounds.x.toFixed(2)}" y="${bounds.y.toFixed(2)}" width="${bounds.width.toFixed(2)}" height="${bounds.height.toFixed(2)}" fill="${escapeXml(colors.background)}"/>${edgeSvg}${nodeSvg}</svg>`;
}

export function toWhiteboardElements(parsed, layoutMap, options = {}) {
  const opts = { ...defaultGraphOptions, ...options };
  const r = opts.nodeRadius;
  const directed = opts.mode === 'directed' || opts.mode === 'flow';
  const elements = [];
  const bounds = graphBounds(parsed.nodes, layoutMap, 0);
  const cx = bounds.x + bounds.width / 2;
  const cy = bounds.y + bounds.height / 2;
  const shift = pos => ({ x: Math.round(pos.x - cx + 420), y: Math.round(pos.y - cy + 260) });

  for (const edge of parsed.edges) {
    if (elements.length >= MAX_ELEMENTS) break;
    const s = layoutMap.get(edge.source);
    const t = layoutMap.get(edge.target);
    if (!s || !t || edge.isSelfLoop) continue;
    const sp = shift(s);
    const tp = shift(t);
    const dx = tp.x - sp.x;
    const dy = tp.y - sp.y;
    const dist = Math.hypot(dx, dy) || 1;
    const pad = Math.min(r, dist * 0.45);
    const sx = sp.x + (dx / dist) * pad;
    const sy = sp.y + (dy / dist) * pad;
    const ex = tp.x - (dx / dist) * pad;
    const ey = tp.y - (dy / dist) * pad;
    const state = edgeVisualState(edge, opts.mode);
    const edgeColor = state === 'saturated' ? '#22a16b' : '#8291a8';
    elements.push(makeElement(directed ? 'arrow' : 'line', Math.round(sx), Math.round(sy), {
      width: Math.round(ex - sx),
      height: Math.round(ey - sy),
      color: edgeColor,
    }));
    if (opts.showLabels && edge.weight && elements.length < MAX_ELEMENTS) {
      elements.push(makeElement('text', Math.round((sx + ex) / 2 - 8), Math.round((sy + ey) / 2 - 16), {
        text: edge.weight.slice(0, 200),
        fontSize: 14,
        color: '#e76b45',
      }));
    }
  }

  for (const node of parsed.nodes) {
    if (elements.length >= MAX_ELEMENTS) break;
    const pos = layoutMap.get(node.id);
    if (!pos) continue;
    const p = shift(pos);
    const isSource = opts.mode === 'flow' && node.id === opts.sourceId;
    const isSink = opts.mode === 'flow' && node.id === opts.sinkId;
    const color = isSource ? '#22a16b' : isSink ? '#9b6de3' : '#3b82f6';
    elements.push(makeElement('ellipse', p.x - r, p.y - r, { width: r * 2, height: r * 2, color }));
    if (elements.length < MAX_ELEMENTS && node.id.trim()) {
      elements.push(makeElement('text', p.x - Math.min(18, node.id.length * 5), p.y - 10, {
        text: node.id.slice(0, 200),
        fontSize: node.id.length > 3 ? 14 : 18,
        color,
      }));
    }
  }

  return elements.slice(0, MAX_ELEMENTS);
}
