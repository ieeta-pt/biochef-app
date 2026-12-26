import { makeReferenceDataValue } from "./dataValue";
import { putBlob } from "../services/blobStore"
import logger from "./logger"

// Text up to this length stays inline in localStorage, larger text goes to IndexedDB like binary data
const INLINE_TEXT_LIMIT = 100000

// The workflow is saved on every change, so only write a value that changed since it was last stored
const storedValues = new Map()

function storeBlobOnce(blobId, value) {
  if (storedValues.get(blobId) === value.data) return
  storedValues.set(blobId, value.data)
  putBlob(blobId, value.data, value.kind).catch((error) => {
    storedValues.delete(blobId)
    logger.error(error)
  })
}

function storeAsReference(value) {
  return value?.kind === "binary" || (value?.kind === "text" && value.data.length > INLINE_TEXT_LIMIT)
}

function sanitizeWorkflowNodes(nodes, { keepText = true, keepValuesAsReference = false } = {}) {
  const referencedIds = new Set()

  const sanitized = nodes.map(node => {
    const outputs = {};

    if (node.type === "inputWorkflowNode") {
      for (const [key, value] of Object.entries(node.data.outputs || {})) {
        if (keepValuesAsReference && storeAsReference(value)) {
          const blobId = node.id + key
          referencedIds.add(blobId)
          storeBlobOnce(blobId, value)
          outputs[key] = makeReferenceDataValue(blobId);
        }
        else if (value?.kind === "text" && keepText) {
          outputs[key] = value;
        }
      }
    }

    return {
      ...node,
      data: {
        ...node.data,
        outputs,
        output: {},
        toolMessages: {},
        isRunning: false,
        runCalled: false
      }
    };
  });

  // forget values of inputs that are gone, so a deleted large input is not kept in memory
  if (keepValuesAsReference) {
    for (const blobId of storedValues.keys()) {
      if (!referencedIds.has(blobId)) storedValues.delete(blobId)
    }
  }

  return sanitized
}

export function prepareWorkflowNodesForLocalStorage(nodes) {
  return sanitizeWorkflowNodes(nodes, {
    keepValuesAsReference: true
  });
}

// Input data stays out of an exported file unless the user asks for it:
// the file is meant to be shared, and the data may be private.
export function prepareWorkflowNodesForExport(nodes, { includeData = false } = {}) {
  return sanitizeWorkflowNodes(nodes, {
    keepText: includeData,
    keepValuesAsReference: false
  });
}

export function workflowHasInputData(nodes) {
  return nodes.some(node =>
    node.type === "inputWorkflowNode" &&
    Object.values(node.data.outputs || {}).some(value => value?.kind === "text")
  );
}
