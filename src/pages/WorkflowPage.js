import {
  Box,
  Container,
  Grid,
  CircularProgress,
  Typography,
  Paper,
  useTheme,
  useMediaQuery
} from '@mui/material';
import React, { useCallback, useContext, useEffect, useState, useMemo, useRef } from 'react';
import { useNodesData, useReactFlow, useStore } from '@xyflow/react';
import { getAllTools, getTool } from '../services/registry/catalog';
import { NotificationContext } from '../contexts/NotificationContext';
import InputPanel from '../components/InputPanel';
import ErrorBoundary from '../components/ErrorBoundary'; // Ensure this component exists
import OperationsPanel from '../components/OperationsPanel';
import RecipePanel from '../components/RecipePanel';
import { loadToolIndex, loadTool } from '../services/registry/catalog';
import ToolParameterSection from '../components/ToolParameterSection';
import ToolOutputPanel from '../components/ToolOutputPanel'
import { detectAllDataTypes } from '../utils/detectDataType';

const WorkflowPage = ({ toolToAdd, onToolAdded }) => {
  const recipePanelRef = useRef();

  const [toolIndexLoaded, setToolIndexLoaded] = useState(false);

  const getInitialTree = () => ({
    id: 'root',
    name: 'Root',
    type: 'folder',
    children: [],
  });

  const [inputTabIndex, setInputTabIndex] = useState({})
  const [selectedFileManagerFiles, setSelectedFileManagerFiles] = useState({});
  const [inputFileManagerTree, setInputFileManagerTree] = useState(getInitialTree());

  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('md'));

  // Only the selection (which node) is kept here. Its data is read live from
  // the graph, so the side panel follows a run and edits go straight into it.
  const [selection, setSelectedNode] = useState(null);
  const liveSelectedNode = useNodesData(selection?.id ?? "");
  const { updateNodeData, viewportInitialized } = useReactFlow();
  const showNotification = useContext(NotificationContext);
  const selectedNode = useMemo(() => {
    if (!selection || !liveSelectedNode) return null;
    return { ...selection, type: liveSelectedNode.type, data: liveSelectedNode.data };
  }, [selection, liveSelectedNode]);
  const selectedNodeData = useMemo(() => {
    return selectedNode ? selectedNode.data : null;
  }, [selectedNode]);

  const selectedNodeConfig = useMemo(() => {
    if (selectedNode && selectedNode.type === "workflowNode" && selectedNodeData) {
      return getTool(selectedNodeData.label);
    }
    return null;
  }, [selectedNode]);

  // load tool index on opening the page
  useEffect(() => {
    const fetchToolIndex = async () => {
      const result = await loadToolIndex();
      setToolIndexLoaded(!!result);
    };

    fetchToolIndex()
  }, []);

  const handleAddOperation = async (toolName) => {
    const loaded = await loadTool(toolName);
    if (!loaded) return;
    const tool = getTool(toolName);
    if (!tool) return;
    recipePanelRef.current.addWorkflowNode(tool);
  };

  // A tool sent from Explore joins once the saved workflow is on the canvas,
  // and once the block that comes chosen is the selection, so it goes under it.
  // With two or more chosen the panel has no selection, so there is none to wait for.
  const chosenOnCanvas = useStore((state) => {
    const chosen = state.nodes.filter((node) => node.selected);
    return chosen.length === 1 ? chosen[0].id : null;
  });
  const addingTool = useRef(false);
  useEffect(() => {
    if (!toolToAdd || !viewportInitialized || addingTool.current) return;
    if (chosenOnCanvas && selection?.id !== chosenOnCanvas) return;
    const tool = getAllTools().find((t) => t.id === toolToAdd);
    if (!tool) {
      showNotification(`There is no tool called "${toolToAdd}" in the catalogue.`, 'error');
      onToolAdded();
      return;
    }
    addingTool.current = true;
    handleAddOperation(tool.name).finally(() => {
      addingTool.current = false;
      onToolAdded();
    });
  }, [toolToAdd, viewportInitialized, chosenOnCanvas, selection]);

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

  if (isMobile) {
    return (
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          height: 'var(--page-height)',
          textAlign: 'center',
          px: 2,
        }}
      >
        <Paper elevation={3} sx={{ padding: 3 }}>
          <Typography variant="h6" gutterBottom>
            Not supported on mobile
          </Typography>
          <Typography variant="body2" color="text.secondary">
            This workflow builder currently requires a larger screen.
            Please use a desktop or tablet device.
          </Typography>
        </Paper>
      </Box>
    );
  }
  else if (!toolIndexLoaded) {
    return (
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          height: 'var(--page-height)',
        }}
      >
        <CircularProgress />
      </Box>
    );
  }

  return (
    <ErrorBoundary>
      <Box
        sx={{
          display: 'flex',
          flexDirection: 'column',
          height: 'var(--page-height)',
        }}
      >
        {/* Main Content */}
        <Container
          maxWidth="false"
          sx={{
            flex: 1,
            py: 2,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden', // Prevents overflow beyond the container
          }}
        >
          <Grid container spacing={2} sx={{ flex: 1, height: '100%', overflow: 'hidden' }}>
            {/* Operations Panel */}
            <Grid
              item
              xs={12}
              md={2.6}
              sx={{
                display: 'flex',
                flexDirection: 'column',
                flexGrow: 1, // Allow it to take available space without stretching
                overflowY: 'auto', // Enable independent scrolling
                height: '100%', // Ensure it does not overflow parent
              }}
            >

              <OperationsPanel
                onAddOperation={handleAddOperation}
                // isWorkflowEmpty={isWorkflowEmpty}
                // isLoading={isLoading}
                setIsLoading={() => { return }}
                // insertAtIndex={insertAtIndex}
                // setInsertAtIndex={setInsertAtIndex}
                // addingATool={addingATool}
                // setAddingATool={setAddingATool}
                filteredTools={[]}
                // setFilteredTools={setFilteredTools}
                // selectedFiles={selectedFiles}
                // tabIndex={0}
                // workflow={workflow}
                selectedNode={selectedNode}
              />
            </Grid>

            {/* Recipe/Workflow Panel */}
            <Grid
              item
              xs={12}
              md={6.8}
              sx={{
                display: 'flex',
                flexDirection: 'column',
                flexGrow: 1, // Allow it to take available space without stretching
                overflowY: 'auto', // Enable independent scrolling
                height: '100%', // Ensure it does not overflow parent
              }}
            >
              {/* TODO: this is a temporary thing, make it better in the future */}

              <RecipePanel
                ref={recipePanelRef}
                selectedNode={selectedNode}
                setSelectedNode={setSelectedNode}
                indexLoaded={toolIndexLoaded}
              />
            </Grid>

            {/* Input and Output Panels */}
            <Grid
              item
              xs={12}
              md={2.6}
              sx={{
                display: 'flex',
                flexDirection: 'column',
                flexGrow: 1, // Allow it to take available space without stretching
                overflowY: 'auto', // Enable independent scrolling
                height: '100%', // Ensure it does not overflow parent
              }}
            >
              {!selectedNode && (
                // <h1>nothing to do</h1>
                <Paper elevation={3} sx={{ padding: 2, height: '100%', display: 'flex', flexDirection: 'column' }}></Paper>
              )}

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

            </Grid>
          </Grid>
        </Container>
      </Box>
    </ErrorBoundary>
  );
};

export default WorkflowPage;