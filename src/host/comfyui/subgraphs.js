/**
 * Flatten ComfyUI 0.37 subgraph instances into the ordinary UI graph shape
 * understood by analysis and conversion. A subgraph is a saved definition
 * (`definitions.subgraphs`) plus an instance node whose `type` is the
 * definition id. The instance exposes promoted inputs/outputs; this module
 * inlines the definition's nodes, connects promoted inputs from the parent,
 * routes the definition's internal outputs to the parent's consumers, and
 * carries promoted widget values onto the internal inputs as explicit
 * overrides. Nested active subgraphs are flattened recursively.
 *
 * The module has no dependencies beyond graph link normalization and is pure:
 * callers pass the parsed UI graph and get a new graph object.
 */
import { normalizeLinks } from './graph.js';
function isObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function allocator() {
    let nodeId = 1;
    let linkId = 1;
    return {
        node: () => nodeId++,
        link: () => linkId++,
    };
}
function clearNodeLinks(node) {
    for (const input of node.inputs ?? []) {
        if (isObject(input))
            input.link = null;
    }
    for (const output of node.outputs ?? []) {
        if (isObject(output))
            output.links = [];
    }
}
function interfaceArrays(def) {
    const inputs = Array.isArray(def.inputs) ? def.inputs : [];
    const outputs = Array.isArray(def.outputs)
        ? def.outputs
        : (isObject(def.outputs) ? [def.outputs] : []);
    return { inputs, outputs };
}
/**
 * Flatten one scope (the top-level graph or a subgraph definition).
 * @param rawNodes - nodes of this scope.
 * @param rawLinks - links of this scope (positional or v0.4 objects).
 * @param prepared - already-flattened subgraph definitions, by id.
 * @param definitionIds - every definition id (including unused/bypassed ones).
 * @param interfaces - optional definition interface; undefined at top level.
 * @returns flattened nodes/links plus the old-link -> new-link mapping.
 */
function flattenScope(rawNodes, rawLinks, prepared, definitionIds, interfaces) {
    const links = normalizeLinks(rawLinks);
    const nodesById = new Map();
    for (const node of rawNodes) {
        if (isObject(node) && typeof node.id === 'number')
            nodesById.set(node.id, node);
    }
    const ids = allocator();
    const outputNodes = [];
    const outputById = new Map();
    const outputLinks = [];
    const linkIdMap = new Map();
    const oldToNewNode = new Map();
    /** Original scope node id -> expansion record, only for active instances. */
    const instances = new Map();
    const addLink = (type, originId, originSlot, targetId, targetSlot) => {
        const id = ids.link();
        const link = [id, originId, originSlot, targetId, targetSlot, typeof type === 'string' ? type : ''];
        outputLinks.push(link);
        const source = outputById.get(originId);
        if (source !== undefined) {
            const output = source.outputs?.[originSlot];
            if (isObject(output)) {
                if (!Array.isArray(output.links))
                    output.links = [];
                output.links.push(id);
            }
        }
        const target = outputById.get(targetId);
        if (target !== undefined) {
            const input = target.inputs?.[targetSlot];
            if (isObject(input))
                input.link = id;
        }
        return id;
    };
    for (const raw of rawNodes) {
        if (!isObject(raw))
            continue;
        if (interfaces !== undefined && (raw.id === interfaces.inputId || raw.id === interfaces.outputId))
            continue;
        const isActiveInstance = definitionIds.has(raw.type) && raw.mode !== 4;
        if (isActiveInstance) {
            const definition = prepared.get(raw.type);
            if (definition === undefined)
                throw new Error(`子图定义 ${raw.type} 尚未准备，无法展开`);
            const record = {
                definition,
                instanceNode: raw,
                nodeMap: new Map(),
                inputPorts: new Map(),
                outputPorts: new Map(),
                widgetValues: new Map(),
                linkedInputs: new Set(),
            };
            const definitionNodes = Array.isArray(definition.nodes) ? definition.nodes : [];
            for (const definitionNode of definitionNodes) {
                if (!isObject(definitionNode) || typeof definitionNode.id !== 'number')
                    continue;
                if (definitionNode.id === interfaces?.inputId || definitionNode.id === interfaces?.outputId)
                    continue;
                const clone = structuredClone(definitionNode);
                const newId = ids.node();
                clone.id = newId;
                clearNodeLinks(clone);
                record.nodeMap.set(definitionNode.id, newId);
                outputNodes.push(clone);
                outputById.set(newId, clone);
            }
            const definitionLinks = normalizeLinks(definition.links);
            // Copy only links wholly inside the definition. The interface links
            // are turned into input/output ports below.
            for (const link of definitionLinks) {
                const origin = record.nodeMap.get(link[1]);
                const target = record.nodeMap.get(link[3]);
                if (origin === undefined || target === undefined)
                    continue;
                addLink(link[5], origin, link[2], target, link[4]);
            }
            const linkById = new Map(definitionLinks.map((link) => [link[0], link]));
            const { inputs: defInputs, outputs: defOutputs } = interfaceArrays(definition);
            const inputPortsByDefIndex = new Map();
            for (let index = 0; index < defInputs.length; index += 1) {
                const entry = defInputs[index];
                const ports = [];
                for (const linkId of Array.isArray(entry?.linkIds) ? entry.linkIds : []) {
                    const link = linkById.get(linkId);
                    if (link === undefined)
                        continue;
                    const target = record.nodeMap.get(link[3]);
                    if (target === undefined)
                        continue;
                    ports.push({ nodeId: target, slot: link[4] });
                }
                inputPortsByDefIndex.set(index, ports);
            }
            const outputPortsByDefIndex = new Map();
            for (let index = 0; index < defOutputs.length; index += 1) {
                const entry = defOutputs[index];
                const ports = [];
                for (const linkId of Array.isArray(entry?.linkIds) ? entry.linkIds : []) {
                    const link = linkById.get(linkId);
                    if (link === undefined)
                        continue;
                    const origin = record.nodeMap.get(link[1]);
                    if (origin === undefined)
                        continue;
                    ports.push({ nodeId: origin, slot: link[2] });
                }
                outputPortsByDefIndex.set(index, ports);
            }
            const instanceInputs = Array.isArray(raw.inputs) ? raw.inputs : [];
            const instanceOutputs = Array.isArray(raw.outputs) ? raw.outputs : [];
            const defInputIndexByName = new Map();
            for (let index = 0; index < defInputs.length; index += 1) {
                if (typeof defInputs[index]?.name === 'string' && !defInputIndexByName.has(defInputs[index].name))
                    defInputIndexByName.set(defInputs[index].name, index);
            }
            for (let index = 0; index < instanceInputs.length; index += 1) {
                const input = instanceInputs[index];
                if (input?.link !== undefined && input?.link !== null)
                    record.linkedInputs.add(index);
                let defIndex = index;
                if (defInputs[defIndex]?.name !== input?.name)
                    defIndex = typeof input?.name === 'string' && defInputIndexByName.has(input.name) ? defInputIndexByName.get(input.name) : index;
                record.inputPorts.set(index, inputPortsByDefIndex.get(defIndex) ?? []);
            }
            const defOutputIndexByName = new Map();
            for (let index = 0; index < defOutputs.length; index += 1) {
                if (typeof defOutputs[index]?.name === 'string' && !defOutputIndexByName.has(defOutputs[index].name))
                    defOutputIndexByName.set(defOutputs[index].name, index);
            }
            for (let index = 0; index < instanceOutputs.length; index += 1) {
                const output = instanceOutputs[index];
                let defIndex = index;
                if (defOutputs[defIndex]?.name !== output?.name)
                    defIndex = typeof output?.name === 'string' && defOutputIndexByName.has(output.name) ? defOutputIndexByName.get(output.name) : index;
                record.outputPorts.set(index, outputPortsByDefIndex.get(defIndex) ?? []);
            }
            const widgets = raw.widgets_values;
            if (Array.isArray(widgets)) {
                let cursor = 0;
                for (let index = 0; index < instanceInputs.length; index += 1) {
                    const input = instanceInputs[index];
                    if (isObject(input?.widget)) {
                        if (cursor < widgets.length)
                            record.widgetValues.set(index, widgets[cursor]);
                        cursor += 1;
                    }
                }
            }
            else if (isObject(widgets)) {
                for (let index = 0; index < instanceInputs.length; index += 1) {
                    const input = instanceInputs[index];
                    if (!isObject(input?.widget))
                        continue;
                    const name = typeof input.widget.name === 'string' ? input.widget.name : input.name;
                    if (typeof name === 'string' && Object.prototype.hasOwnProperty.call(widgets, name))
                        record.widgetValues.set(index, widgets[name]);
                }
            }
            // A promoted widget value is a static value for its internal target.
            // A parent link (handled below) always wins over this value.
            for (let index = 0; index < instanceInputs.length; index += 1) {
                if (record.linkedInputs.has(index) || !record.widgetValues.has(index))
                    continue;
                const ports = record.inputPorts.get(index) ?? [];
                const value = record.widgetValues.get(index);
                for (const port of ports) {
                    const targetNode = outputById.get(port.nodeId);
                    const input = targetNode?.inputs?.[port.slot];
                    if (isObject(input))
                        input.override = { value };
                }
            }
            instances.set(raw.id, record);
            continue;
        }
        const clone = structuredClone(raw);
        const newId = ids.node();
        clone.id = newId;
        clearNodeLinks(clone);
        oldToNewNode.set(raw.id, newId);
        outputNodes.push(clone);
        outputById.set(newId, clone);
    }
    const outputOrigin = (link) => {
        if (interfaces !== undefined && link[1] === interfaces.inputId)
            return { nodeId: interfaces.inputId, slot: link[2] };
        const instance = instances.get(link[1]);
        if (instance !== undefined)
            return instance.outputPorts.get(link[2])?.[0];
        const mapped = oldToNewNode.get(link[1]);
        return mapped === undefined ? undefined : { nodeId: mapped, slot: link[2] };
    };
    const outputTargets = (link) => {
        if (interfaces !== undefined && link[3] === interfaces.outputId)
            return [{ nodeId: interfaces.outputId, slot: link[4] }];
        const instance = instances.get(link[3]);
        if (instance !== undefined)
            return instance.inputPorts.get(link[4]) ?? [];
        const mapped = oldToNewNode.get(link[3]);
        return mapped === undefined ? [] : [{ nodeId: mapped, slot: link[4] }];
    };
    for (const link of links) {
        const origin = outputOrigin(link);
        if (origin === undefined)
            continue;
        const targets = outputTargets(link);
        if (targets.length === 0)
            continue;
        const idsCreated = [];
        for (const target of targets)
            idsCreated.push(addLink(link[5], origin.nodeId, origin.slot, target.nodeId, target.slot));
        linkIdMap.set(link[0], idsCreated);
    }
    return { nodes: outputNodes, links: outputLinks, linkIdMap };
}
/**
 * Replace active subgraph instances in a ComfyUI UI graph with their
 * definitions' internal nodes. Returns the input graph untouched when the
 * graph has no active subgraph instance.
 */
export function flattenSubgraphs(graph) {
    if (!isObject(graph) || !Array.isArray(graph.nodes) || !Array.isArray(graph.links))
        return graph;
    const definitions = new Map();
    for (const definition of Array.isArray(graph.definitions?.subgraphs) ? graph.definitions.subgraphs : []) {
        if (isObject(definition) && typeof definition.id === 'string')
            definitions.set(definition.id, definition);
    }
    if (definitions.size === 0)
        return graph;
    const hasActiveInstance = (nodes) => Array.isArray(nodes) && nodes.some((node) => isObject(node) && definitions.has(node.type) && node.mode !== 4);
    if (!hasActiveInstance(graph.nodes))
        return graph;
    const definitionIds = new Set(definitions.keys());
    const prepared = new Map();
    const prepare = (id, stack) => {
        if (prepared.has(id))
            return prepared.get(id);
        if (stack.includes(id))
            throw new Error(`子图定义存在递归引用：${[...stack, id].join(' → ')}`);
        const definition = definitions.get(id);
        if (definition === undefined)
            throw new Error(`子图定义 ${id} 不存在`);
        const nested = Array.isArray(definition.nodes) ? definition.nodes : [];
        for (const node of nested) {
            if (isObject(node) && definitions.has(node.type) && node.mode !== 4)
                prepare(node.type, [...stack, id]);
        }
        const inputId = typeof definition.inputNode?.id === 'number' ? definition.inputNode.id : -10;
        const outputId = typeof definition.outputNode?.id === 'number' ? definition.outputNode.id : -20;
        const flat = flattenScope(nested, definition.links, prepared, definitionIds, { inputId, outputId });
        const { inputs, outputs } = interfaceArrays(definition);
        const remapLinkIds = (linkIds) => {
            if (!Array.isArray(linkIds))
                return [];
            const next = [];
            for (const linkId of linkIds) {
                const mapped = flat.linkIdMap.get(linkId);
                if (mapped !== undefined)
                    next.push(...mapped);
            }
            return next;
        };
        const next = {
            ...definition,
            nodes: flat.nodes,
            links: flat.links,
            inputs: inputs.map((entry) => ({ ...entry, linkIds: remapLinkIds(entry?.linkIds) })),
            outputs: outputs.map((entry) => ({ ...entry, linkIds: remapLinkIds(entry?.linkIds) })),
        };
        prepared.set(id, next);
        return next;
    };
    for (const node of graph.nodes) {
        if (isObject(node) && definitions.has(node.type) && node.mode !== 4)
            prepare(node.type, []);
    }
    const flat = flattenScope(graph.nodes, graph.links, prepared, definitionIds, undefined);
    const result = {
        ...graph,
        nodes: flat.nodes,
        links: flat.links,
    };
    delete result.definitions;
    return result;
}
