import {
  Box,
  Typography,
  Paper,
} from '@mui/material';
import React, { useState, useMemo } from 'react';
import { useNodesData, useReactFlow } from '@xyflow/react';
import { getTool } from '../services/registry/catalog';
import InputPanel from '../components/InputPanel';
import ErrorBoundary from '../components/ErrorBoundary';
import ToolParameterSection from '../components/ToolParameterSection';
import ToolOutputPanel from '../components/ToolOutputPanel'
import { WorkflowNode } from '../components/nodes/WorkflowNode';
import { OutputWorkflowNode } from '../components/nodes/OutputWorkflowNode';
import { InputWorkflowNode } from '../components/nodes/InputWorkflowNode';
import { WorkflowEdge } from '../components/nodes/WorkflowEdge';

// The blocks of the canvas and the panel of the chosen one, until the builder has its own.
export const nodeTypes = {
  workflowNode: WorkflowNode,
  outputWorkflowNode: OutputWorkflowNode,
  inputWorkflowNode: InputWorkflowNode,
};

export const edgeTypes = {
  workflowEdge: WorkflowEdge,
};

const WorkflowPanel = ({ selectedId }) => {
  const getInitialTree = () => ({
    id: 'root',
    name: 'Root',
    type: 'folder',
    children: [],
  });

  const [inputTabIndex, setInputTabIndex] = useState({})
  const [selectedFileManagerFiles, setSelectedFileManagerFiles] = useState({});
  const [inputFileManagerTree, setInputFileManagerTree] = useState(getInitialTree());

  // Its data is read live from the graph, so the panel follows a run and edits go straight into it.
  const liveSelectedNode = useNodesData(selectedId ?? "");
  const { updateNodeData } = useReactFlow();
  const selection = selectedId ? { id: selectedId } : null;
  const selectedNode = useMemo(() => {
    if (!selection || !liveSelectedNode) return null;
    return { ...selection, type: liveSelectedNode.type, data: liveSelectedNode.data };
  }, [selectedId, liveSelectedNode]);
  const selectedNodeData = useMemo(() => {
    return selectedNode ? selectedNode.data : null;
  }, [selectedNode]);

  const selectedNodeConfig = useMemo(() => {
    if (selectedNode && selectedNode.type === "workflowNode" && selectedNodeData) {
      return getTool(selectedNodeData.label);
    }
    return null;
  }, [selectedNode]);

  const updateSelectedNodeData = (newData) => {
    if (!selection) return;
    updateNodeData(selection.id, newData);
  };

  const handleUpdateSelectedInputNode = (dataValue) => {
    updateSelectedNodeData({ outputs: { "out": dataValue } })
  };

  function handleToggleParam(name) {
    if (!selectedNode) return;

    const oldParam = selectedNodeData.paramValues?.[name] || {};

    const newParamValues = {
      ...selectedNodeData.paramValues,
      [name]: {
        ...oldParam,
        enabled: !oldParam.enabled,
      },
    };

    updateSelectedNodeData({ paramValues: newParamValues });
  }

  function handleChangeParam(name, value) {
    if (!selectedNode) return;

    const oldParam = selectedNodeData.paramValues?.[name] || {};

    const newParamValues = {
      ...selectedNodeData.paramValues,
      [name]: {
        enabled: oldParam.enabled ?? true,
        value: value,
      },
    };

    updateSelectedNodeData({ paramValues: newParamValues });
  }

  return (
    <ErrorBoundary>
      <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
        {/* NOTE(andrade) 
            I'm reusing the old panels instead of creating new ones
            that is the reason for these horrendous looking wrappers.
            These panels expect tree and selectedFiles to be useStates
            but now we need different ones for each node.
            It would probably be a good idea either to adapt the panels or
            just make new ones altogether so this doesn't have to exist.
        */}
        {selectedNode && selectedNode.type === 'inputWorkflowNode' && (
          <InputPanel
            tabIndex={inputTabIndex?.[selectedNode.id] ?? 0}
            setTabIndex={(value) =>
              setInputTabIndex(prev => ({
                ...prev,
                [selectedNode.id]: value
              }))
            }
            selectedFiles={selectedFileManagerFiles?.[selectedNode.id] ?? new Set()}
            setSelectedFiles={(updater) =>
              setSelectedFileManagerFiles(prev => {
                const currentFiles = prev[selectedNode.id] || new Set()
                const newFiles = typeof updater === "function" ? updater(currentFiles) : updater;
                return {
                  ...prev,
                  [selectedNode.id]: newFiles,
                };
              })
            }
            inputData={selectedNodeData.outputs?.["out"] ?? ""}
            setInputData={handleUpdateSelectedInputNode}
            tree={inputFileManagerTree ?? getInitialTree()}
            setTree={(updater) =>
              setInputFileManagerTree(prev =>
                typeof updater === "function" ? updater(prev) : updater
              )
            }
          />
        )}

        {selectedNode && selectedNode.type === 'workflowNode' && (
          <Paper elevation={3} sx={{ padding: 2, height: '100%', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', position: 'relative' }}>
              <Typography variant="h6" gutterBottom>{selectedNodeData.label}</Typography>
            </Box>
            <Box sx={{ flexGrow: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
              <Box sx={{ marginBottom: 3 }}>
                <Typography variant="body1" gutterBottom>
                  Supported Formats
                </Typography>
                <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                  {/* Inputs */}
                  <Box sx={{ flex: 1 }}>
                    <Typography variant="body2" sx={{ color: 'text.secondary' }}>Input:</Typography>
                    {selectedNodeConfig.io?.inputs?.length > 0 ? (
                      selectedNodeConfig.io.inputs.map((input, index, arr) => (
                        <Typography key={input.name} variant="body2">
                          {arr.length > 1 ? `${input.name}: ` : ''}
                          {input.types.join(', ')}
                        </Typography>
                      ))
                    ) : (
                      <Typography variant="body2">None available</Typography>
                    )}
                  </Box>

                  {/* Outputs */}
                  <Box sx={{ flex: 1 }}>
                    <Typography variant="body2" sx={{ color: 'text.secondary' }}>Output:</Typography>
                    {selectedNodeConfig.io?.outputs?.length > 0 ? (
                      selectedNodeConfig.io.outputs.map((output, index, arr) => (
                        <Typography key={output.name} variant="body2">
                          {arr.length > 1 ? `${output.name}: ` : ''}
                          {output.types.join(', ')}
                        </Typography>
                      ))
                    ) : (
                      <Typography variant="body2">None available</Typography>
                    )}
                  </Box>
                </Box>
              </Box>
              <Box sx={{ flex: 1, overflowY: 'auto', minHeight: 0 }}>
                <Paper elevation={0} sx={{
                  transition: 'transform 150ms ease, background-color 300ms ease, border-color 300ms ease',
                  marginBottom: 1, padding: 1, borderRadius: 1, cursor: 'grab', backgroundColor: 'white'
                }}>
                  <ToolParameterSection
                    toolConfig={selectedNodeConfig}
                    parameters={selectedNodeData.paramValues}
                    validationErrors={{}}
                    handleParameterChange={handleChangeParam}
                    toggleParameter={handleToggleParam}
                  />
                </Paper>
              </Box>
              {/* <Box>
                <ToolOutputPanel outputData={selectedNodeData.outputs} rows={5} />
              </Box> */}
            </Box>
          </Paper>
        )}

        {selectedNode && selectedNode.type === 'outputWorkflowNode' && (
          <ToolOutputPanel
            outputData={selectedNodeData.output}
            // setOutputData={setOutputData} 
            // tool={selectedTool} 
            // inputData={inputData} 
            // page={'ToolPage'} 
            rows={25}
          />
        )}
      </Box>
    </ErrorBoundary>
  );
};

export default WorkflowPanel;
