import React, { useEffect, useContext, useCallback, useImperativeHandle, forwardRef, useState, useRef } from 'react';
import { ReactFlow, useStoreApi, useReactFlow, useNodesState, useEdgesState, applyNodeChanges, applyEdgeChanges, addEdge, Background, BackgroundVariant, ViewportPortal, Panel } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Paper, Button, Box, CircularProgress, Dialog, DialogTitle, DialogContent, DialogActions, Typography } from '@mui/material';
import { WorkflowNode } from './nodes/WorkflowNode';
import { OutputWorkflowNode } from './nodes/OutputWorkflowNode';
import { InputWorkflowNode } from './nodes/InputWorkflowNode';
import { WorkflowEdge } from './nodes/WorkflowEdge';
import { toolHasNoInputs, toolReferenceOf } from '../services/registry/catalog';
import { runTools } from '../services/browserRuntime';
import { NotificationContext } from '../contexts/NotificationContext';
import { fromFile, hasInputData, toFile } from '../core/workflow/file';
import { listed } from '../core/workflow/notices';
import { chooseFile, download } from '../services/files';
import { loadDraft, saveDraft } from '../services/drafts';
import { openWorkflow } from '../services/openWorkflow';
import { boundsOf, workflows } from '../core/workflow/graph';
import { connectionFits, edgeWhenAdded } from '../core/workflow/connections';
import { invocationsOf } from '../core/workflow/invocations';
import { workflowRules } from '../services/workflowRules';
import logger from '../utils/logger';
import { resolveCollisions } from '../core/workflow/collisions';

const RecipePanel = forwardRef(({ selectedNode, setSelectedNode, indexLoaded }, ref) => {
  const [nodes, setNodes] = useNodesState([]);
  const [edges, setEdges] = useEdgesState([]);

  const defaultNodeWidth = 150
  const defaultNodeHeight = 40

  const store = useStoreApi()
  const { updateNodeData, screenToFlowPosition, getNode, getViewport, setViewport, toObject, setCenter } = useReactFlow();
  const showNotification = useContext(NotificationContext);

  const [renderWorklowBoxes, setRenderWorklowBoxes] = useState(true);

  const [workflowLoaded, setWorkflowLoaded] = useState(false);
  const saveFailureShown = useRef(false);

  // The tools of the draft that are in the catalogue and did not load.
  const [notLoaded, setNotLoaded] = useState([]);

  const openDraft = async (without = []) => {
    setNotLoaded([]);
    const draft = await loadDraft();
    if (draft && 'error' in draft) {
      showNotification(`The workflow saved in this browser could not be opened. ${draft.error}`, "error");
    }

    if (draft?.canvas) {
      const opened = await openWorkflow(draft.canvas, without);
      // The canvas stays closed, because opening it would save the draft without those steps.
      if ('notLoaded' in opened) {
        setNotLoaded([...without, ...opened.notLoaded]);
        return;
      }
      setNodes(opened.canvas.nodes);
      setEdges(opened.canvas.edges);
      if (opened.canvas.viewport) setViewport(opened.canvas.viewport);
      for (const { text, severity } of opened.notices) showNotification(text, severity);
    }

    // add an initial input node if the workflow was empty
    if (!draft?.canvas || draft.canvas.nodes.length == 0) {
      setNodes([{
        id: `input-${Date.now()}`,
        type: 'inputWorkflowNode',
        data: { label: "Input" },
        position: {
          x: 0,
          y: 200,
        },
        selected: true
      }])
    }

    setWorkflowLoaded(true);
  };

  useEffect(() => {
    if (indexLoaded) openDraft();
  }, [indexLoaded])

  // TODO(andrade)
  // Make this more reasonable then just storing at every change.
  // Running this every change is doomed to give performance issues.
  useEffect(() => {
    if (!workflowLoaded) return;

    try {
      saveDraft(toObject());
      saveFailureShown.current = false;
    } catch (error) {
      logger.error(error);
      if (!saveFailureShown.current) {
        saveFailureShown.current = true;
        showNotification("The workflow could not be saved in the browser, so it will not survive a reload.", 'error');
      }
    }
  }, [nodes, edges]);

  const onNodesChange = useCallback((changes) => {
    setNodes((prev) => applyNodeChanges(changes, prev));
  }, []);

  const onEdgesChange = useCallback((changes) => {
    setEdges((prev) => applyEdgeChanges(changes, prev));
  }, []);

  const onConnect = useCallback((params) => {
    setEdges((prev) =>
      addEdge(
        {
          ...params,
          type: 'workflowEdge',
        },
        prev
      )
    );
  }, [setEdges]);

  const applyCollisionResolution = (nodes) => {
    return resolveCollisions(nodes, {
      maxIterations: 100,
      overlapThreshold: 0.5,
      margin: 5,
    });
  };

  const onNodeDragStop = useCallback(() => {
    setNodes((nds) => applyCollisionResolution(nds));
  }, [setNodes]);

  const resolveAndSetNodes = useCallback((updater) => {
    setNodes((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      return applyCollisionResolution(next);
    });
  }, [setNodes]);

  const onSelectionChange = useCallback((params) => {
    if (params.nodes.length == 1) {
      const newNode = params.nodes[0]
      if (!selectedNode || selectedNode.id != newNode.id) {
        setSelectedNode(newNode)
      }
    }
    else {
      setSelectedNode(null)
    }
  });

  const onNodesDelete = useCallback((nodes) => {
    for (const node of nodes) {
      if (node.id == selectedNode?.id) {
        setSelectedNode(null)
      }
    }
  });

  const getCenterPosition = () => {
    const { domNode } = store.getState()
    const boundingRect = domNode?.getBoundingClientRect()

    return screenToFlowPosition({
      x: boundingRect.x + boundingRect.width / 2,
      y: boundingRect.y + boundingRect.height / 2,
    })
  }

  const addNode = ({ id, type, data = {} }) => {
    const referenceNode = selectedNode ? getNode(selectedNode.id) : null

    let position = null
    if (referenceNode && type != "inputWorkflowNode") {
      position = {
        x: referenceNode.position.x,
        y: referenceNode.position.y + defaultNodeHeight * 2
      }
    }
    else {
      const center = getCenterPosition();
      position = {
        x: center.x - defaultNodeWidth / 2,
        y: center.y - defaultNodeHeight / 2,
      }
    }

    const newNode = {
      id, type, data, position
    };

    resolveAndSetNodes(prevNodes => {
      let updatedNodes = prevNodes

      if (newNode.type != "outputWorkflowNode") {
        updatedNodes = prevNodes.map(n => ({
          ...n,
          selected: false
        }));
        newNode.selected = true
      }

      return [
        ...updatedNodes,
        newNode
      ];
    });

    const newEdge = referenceNode && edgeWhenAdded(referenceNode, newNode, edges, workflowRules)
    if (newEdge) {
      setEdges((prev) => addEdge({ ...newEdge, type: "workflowEdge" }, prev));
    }

    return id;
  };

  const addWorkflowNode = (toolDefinition) => {
    let initialParamValues = {};
    let toolMessages = { "Parameter": {} }

    toolDefinition.parameters.forEach(param => {
      initialParamValues[param.name] = {
        enabled: param.required ?? false,
        value: param.default !== undefined ? param.default : '',
      };
    });

    const missingRequiredParameters = toolDefinition.parameters.some(param =>
      param.required && param.type != "flag" && !initialParamValues?.[param.name]?.value
    );

    if (missingRequiredParameters) {
      toolMessages["Parameter"].error = ["Missing Required Parameters"]
    }

    return addNode({
      id: `${toolDefinition.id}-${Date.now()}`,
      type: "workflowNode",
      data: {
        label: toolDefinition.name,
        outputs: {},
        output: "",
        repo: toolReferenceOf(toolDefinition),
        version: toolDefinition.version,
        paramValues: initialParamValues,
        toolMessages
      },
    });
  };

  const addInputNode = () => {
    return addNode({
      id: `input-${Date.now()}`,
      type: "inputWorkflowNode",
      data: {
        label: "Input",
      }
    });
  };

  const addOutputNode = () => {
    return addNode({
      id: `output-${Date.now()}`,
      type: "outputWorkflowNode",
      data: {
        label: "Output",
      }
    });
  };

  const clearWorkflow = () => {
    setNodes([]);
    setEdges([]);
    setSelectedNode(null)
  };

  // Export Workflow
  const [exportDialogOpen, setExportDialogOpen] = useState(false);

  const downloadWorkflow = useCallback((withData) => {
    download('workflow.json', toFile(toObject(), { withData, rules: workflowRules }));
  }, [toObject]);

  const exportWorkflow = useCallback(() => {
    if (nodes.length === 0) return;

    if (hasInputData({ nodes, edges })) {
      setExportDialogOpen(true);
    } else {
      downloadWorkflow(false);
    }
  }, [nodes, edges, downloadWorkflow]);

  // Import Workflow
  const importWorkflow = useCallback(async () => {
    const file = await chooseFile('application/json');
    if (!file) return;

    const read = fromFile(await file.text());
    if ('error' in read) {
      showNotification(read.error, "error");
      return;
    }

    const opened = await openWorkflow(read.canvas);
    if ('notLoaded' in opened) {
      showNotification(`${listed(opened.notLoaded)} could not be loaded, so the file was not opened. Try again in a moment.`, "error");
      return;
    }
    setNodes(opened.canvas.nodes);
    setEdges(opened.canvas.edges);
    if (opened.canvas.viewport) setViewport(opened.canvas.viewport);
    if (opened.notices.length === 0) showNotification("Workflow imported successfully", "info");
    for (const { text, severity } of opened.notices) showNotification(text, severity);
  }, [setNodes, setEdges, setViewport, showNotification]);

  useImperativeHandle(ref, () => ({
    addWorkflowNode,
  }));

  const resetViewportPosition = () => {
    if (!nodes.length) return;

    const { x, y, width, height } = boundsOf(nodes);
    setCenter(x + width / 2, y + height / 2, { zoom: getViewport().zoom, duration: 300 });
  };

  async function runWorkflow(component) {
    const result = invocationsOf({ nodes, edges }, component, workflowRules)
    if (result.reason) {
      showNotification(result.reason, "error")
      return
    }
    const toolInvocations = result.invocations

    for (const nodeId of component) {
      if (getNode(nodeId).type == "workflowNode") {
        updateNodeData(nodeId, { outputs: {}, isRunning: true })
      }
    }

    try {
      const { outputs, errors } = await runTools(
        toolInvocations,
        (nodeId, outputs, errors) => {
          const messages = {
            ...(getNode(nodeId).data.toolMessages ?? {}),
            "Output": {},
          };

          const error = errors.join("\n")
          if (error) {
            const stderrLines = error.split('\n').map(line => line.trim()).filter(Boolean);

            const hasOutput = Object.values(outputs).some(
              value => value !== undefined && value !== null && value.data !== ''
            );
            const failed = error && !hasOutput

            if (failed) {
              messages["Output"].error = stderrLines;
            } else {
              messages["Output"].info = stderrLines;
            }
          }

          updateNodeData(nodeId, {
            outputs,
            toolMessages: messages,
            isRunning: false
          })
        }
      )
    } catch (error) {
      console.error("Failed to run the workflow:", error);
      showNotification(`Could not run the workflow: ${error.message}`, "error");
      for (const nodeId of component) {
        if (getNode(nodeId)?.type == "workflowNode") {
          updateNodeData(nodeId, { isRunning: false })
        }
      }
    }
  }

  const WorkflowButton = ({ children, ...props }) => (
    <Button
      variant='outlined'
      sx={{
        borderColor: 'lightgray',
        color: 'darkslategrey',
        background: 'rgba(255, 255, 255, 1)',
        '&:hover': {
          borderColor: 'lightgray',
          background: 'rgba(240, 240, 240, 1)',
        },
        margin: 0.5
      }}
      disableElevation
      {...props}
    >
      {children}
    </Button>
  );

  const isValidConnection = (connection) => {
    const { source, sourceHandle, target, targetHandle } = connection;
    return connectionFits(getNode(source), sourceHandle, getNode(target), targetHandle, workflowRules)
  };

  if (!workflowLoaded) {
    return (
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          height: 'var(--page-height)',
        }}
      >
        {notLoaded.length === 0 ? <CircularProgress /> : (
          <Box role="alert" sx={{ maxWidth: 460, px: 3 }}>
            <Typography>
              {listed(notLoaded)} could not be loaded, and your workflow uses {notLoaded.length === 1 ? 'it' : 'them'}. The workflow is still saved in this browser.
            </Typography>
            <Box sx={{ display: 'flex', gap: 1, mt: 2 }}>
              <Button variant="contained" disableElevation onClick={() => openDraft()}>Try again</Button>
              <Button onClick={() => openDraft(notLoaded)}>Open it without {notLoaded.length === 1 ? 'that step' : 'those steps'}</Button>
            </Box>
          </Box>
        )}
      </Box>
    );
  }

  return (
    <Paper elevation={3} sx={{ width: '100%', height: '100%' }}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onNodeDragStop={onNodeDragStop}
        onNodesDelete={onNodesDelete}
        onSelectionChange={onSelectionChange}
        nodeTypes={{
          workflowNode: WorkflowNode,
          outputWorkflowNode: OutputWorkflowNode,
          inputWorkflowNode: InputWorkflowNode
        }}
        edgeTypes={{
          workflowEdge: WorkflowEdge,
        }}
        isValidConnection={isValidConnection}
        fitView
      >
        <Background bgColor="#FFFFFF" color='#009688' variant={BackgroundVariant.Dots} />

        <Panel>
          <WorkflowButton onClick={addInputNode}>
            Add Input Node
          </WorkflowButton>
          <WorkflowButton onClick={addOutputNode}>
            Add Output Node
          </WorkflowButton>
          <WorkflowButton onClick={importWorkflow}>
            Import Workflow
          </WorkflowButton>
          <WorkflowButton onClick={exportWorkflow}>
            Export Workflow
          </WorkflowButton>
          <WorkflowButton onClick={clearWorkflow}>
            Clear Workflow
          </WorkflowButton>
          <WorkflowButton onClick={resetViewportPosition}>
            Recenter
          </WorkflowButton>
          <WorkflowButton onClick={() => setRenderWorklowBoxes(!renderWorklowBoxes)} >
            Toggle Workflow Groups
          </WorkflowButton>
        </Panel>

      </ReactFlow>
      <Dialog open={exportDialogOpen} onClose={() => setExportDialogOpen(false)}>
        <DialogTitle>Include your input data?</DialogTitle>
        <DialogContent>
          The workflow can be exported with or without the data loaded in its Input nodes.
          Anyone who opens a file with data can read it.
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setExportDialogOpen(false)}>Cancel</Button>
          <Button
            onClick={() => {
              setExportDialogOpen(false);
              downloadWorkflow(true);
            }}
          >
            Export with data
          </Button>
          <Button
            variant="contained"
            autoFocus
            onClick={() => {
              setExportDialogOpen(false);
              downloadWorkflow(false);
            }}
          >
            Export without data
          </Button>
        </DialogActions>
      </Dialog>

      <ViewportPortal>
        {renderWorklowBoxes && workflows({ nodes, edges }).map((component, idx) => {
          const bounds = boundsOf(nodes.filter(n => component.includes(n.id)));
          const componentNodes = component.map((n) => getNode(n)).filter(Boolean);

          const hasWorkflowNode = componentNodes.some((n) => n.type === "workflowNode");

          const hasInputNode = componentNodes.some((n) =>
            n.type === "inputWorkflowNode" ||
            (n.type === "workflowNode" && toolHasNoInputs(n.data?.label))
          );

          if (!hasWorkflowNode || !hasInputNode) {
            return;
          }

          return (
            <React.Fragment key={idx}>
              <div
                style={{
                  position: 'absolute',
                  left: bounds.x - 20,
                  top: bounds.y - 20,
                  width: bounds.width + 40,
                  height: bounds.height + 40,
                  border: '1px solid rgba(0,0,0,0.1)',
                  borderRadius: 8,
                  pointerEvents: 'none',
                }}
              />

              <div
                style={{
                  position: 'absolute',
                  left: bounds.x - 30,
                  top: bounds.y - 30,
                  pointerEvents: 'all',
                  // transform: 'translateX(-50%)',
                }}
              >
                <Button
                  variant="contained"
                  sx={{
                    minWidth: 24,
                    width: 24,
                    height: 24,
                    padding: 0,
                    fontSize: 10,
                  }}
                  onClick={() => runWorkflow(component)}
                >
                  ▶
                </Button>
              </div>
            </React.Fragment>
          );
        })}
      </ViewportPortal>
    </Paper>
  );
});

export default RecipePanel;