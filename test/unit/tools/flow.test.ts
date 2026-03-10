import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals'
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js"

// ---- Mock external dependencies before importing the module under test ----

const mockWithConnectionRetry = jest.fn<(alias: any, op: any) => Promise<any>>()
jest.unstable_mockModule('../../../src/common/connection.js', () => ({
  withConnectionRetry: mockWithConnectionRetry,
}))

const mockTestFlow = jest.fn<(...args: any[]) => Promise<any>>()
const mockCopyFlow = jest.fn<(...args: any[]) => Promise<any>>()
jest.unstable_mockModule('@sonisoft/now-sdk-ext-core', () => ({
  FlowManager: jest.fn().mockImplementation(() => ({
    testFlow: mockTestFlow,
    copyFlow: mockCopyFlow,
  })),
}))

// Dynamic import after mocks (required for ESM)
const { registerTestFlowTool, registerCopyFlowTool } = await import('../../../src/tools/flow.js')

// ============================================================
// test_flow
// ============================================================

describe('test_flow tool', () => {
  let server: McpServer
  let client: Client

  beforeEach(async () => {
    jest.clearAllMocks()
    mockWithConnectionRetry.mockImplementation(async (_alias: any, operation: any) => {
      return operation({})
    })

    server = new McpServer({ name: "test-server", version: "1.0.0" })
    registerTestFlowTool(server)

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await server.connect(serverTransport)

    client = new Client({ name: "test-client", version: "1.0.0" })
    await client.connect(clientTransport)
  })

  afterEach(async () => {
    await client.close()
    await server.close()
  })

  describe('tool registration', () => {
    it('should be listed as a registered tool', async () => {
      const { tools } = await client.listTools()
      expect(tools.map((t) => t.name)).toContain('test_flow')
    })

    it('should have the expected input schema properties', async () => {
      const { tools } = await client.listTools()
      const tool = tools.find((t) => t.name === 'test_flow')!
      const props = tool.inputSchema.properties!
      expect(props).toHaveProperty('instance')
      expect(props).toHaveProperty('flow_id')
      expect(props).toHaveProperty('output_map')
      expect(props).toHaveProperty('scope')
      expect(props).toHaveProperty('run_on_thread')
    })

    it('should require flow_id and output_map but not instance, scope, or run_on_thread', async () => {
      const { tools } = await client.listTools()
      const tool = tools.find((t) => t.name === 'test_flow')!
      expect(tool.inputSchema.required).toContain('flow_id')
      expect(tool.inputSchema.required).toContain('output_map')
      expect(tool.inputSchema.required).not.toContain('instance')
      expect(tool.inputSchema.required).not.toContain('scope')
      expect(tool.inputSchema.required).not.toContain('run_on_thread')
    })
  })

  describe('execution', () => {
    it('should show synchronous completion message when run_on_thread is true (default)', async () => {
      mockTestFlow.mockResolvedValue({
        success: true,
        contextId: 'abc123def456789012345678abcdef01',
      })

      const result = await client.callTool({
        name: 'test_flow',
        arguments: {
          flow_id: '887dda5583237210fdb8f7b6feaad32c',
          output_map: { current: '0ecd7552db252200a6a2b31be0b8f5e6', table_name: 'change_request' },
        },
      })

      expect(result.isError).toBeFalsy()
      const text = (result.content as any[])[0].text
      expect(text).toContain('=== Flow Test Result ===')
      expect(text).toContain('Success: true')
      expect(text).toContain('Context ID: abc123def456789012345678abcdef01')
      expect(text).toContain('ran synchronously')
      expect(text).toContain('get_flow_outputs')
      expect(text).not.toContain('get_flow_context_status')
    })

    it('should show polling message when run_on_thread is false', async () => {
      mockTestFlow.mockResolvedValue({
        success: true,
        contextId: 'abc123def456789012345678abcdef01',
      })

      const result = await client.callTool({
        name: 'test_flow',
        arguments: {
          flow_id: '887dda5583237210fdb8f7b6feaad32c',
          output_map: { current: '0ecd7552db252200a6a2b31be0b8f5e6', table_name: 'change_request' },
          run_on_thread: false,
        },
      })

      expect(result.isError).toBeFalsy()
      const text = (result.content as any[])[0].text
      expect(text).toContain('get_flow_context_status')
      expect(text).not.toContain('ran synchronously')
    })

    it('should pass the instance alias to withConnectionRetry', async () => {
      mockTestFlow.mockResolvedValue({ success: true, contextId: 'ctx123' })

      await client.callTool({
        name: 'test_flow',
        arguments: {
          instance: 'dev224436',
          flow_id: 'abc123',
          output_map: { current: 'rec123', table_name: 'incident' },
        },
      })

      expect(mockWithConnectionRetry).toHaveBeenCalledWith('dev224436', expect.any(Function))
    })

    it('should pass correct options to FlowManager.testFlow', async () => {
      mockTestFlow.mockResolvedValue({ success: true, contextId: 'ctx456' })

      await client.callTool({
        name: 'test_flow',
        arguments: {
          flow_id: 'myflow123',
          output_map: { current: 'rec456', table_name: 'change_request' },
          scope: 'scopeid789',
          run_on_thread: false,
        },
      })

      expect(mockTestFlow).toHaveBeenCalledWith({
        flowId: 'myflow123',
        outputMap: { current: 'rec456', table_name: 'change_request' },
        scope: 'scopeid789',
        runOnThread: false,
      })
    })

    it('should default run_on_thread to true when omitted', async () => {
      mockTestFlow.mockResolvedValue({ success: true, contextId: 'ctx789' })

      await client.callTool({
        name: 'test_flow',
        arguments: {
          flow_id: 'myflow123',
          output_map: { current: 'rec123', table_name: 'incident' },
        },
      })

      expect(mockTestFlow).toHaveBeenCalledWith(
        expect.objectContaining({ runOnThread: true })
      )
    })

    it('should include error code in output when non-zero', async () => {
      mockTestFlow.mockResolvedValue({
        success: false,
        errorMessage: 'Flow definition not found',
        errorCode: 404,
      })

      const result = await client.callTool({
        name: 'test_flow',
        arguments: {
          flow_id: 'bad_flow',
          output_map: {},
        },
      })

      expect(result.isError).toBeFalsy()
      const text = (result.content as any[])[0].text
      expect(text).toContain('Success: false')
      expect(text).toContain('Error: Flow definition not found')
      expect(text).toContain('Error Code: 404')
    })

    it('should add blank line separator before error when contextId is also present', async () => {
      mockTestFlow.mockResolvedValue({
        success: false,
        contextId: 'ctx123',
        errorMessage: 'Flow failed mid-execution',
        errorCode: 0,
      })

      const result = await client.callTool({
        name: 'test_flow',
        arguments: {
          flow_id: 'myflow',
          output_map: {},
        },
      })

      const text = (result.content as any[])[0].text
      expect(text).toContain('Context ID: ctx123')
      expect(text).toContain('\nError: Flow failed mid-execution')
      // Ensure blank line separates contextId block from error
      expect(text).toMatch(/ran synchronously[\s\S]*\n\nError:/)
    })
  })

  describe('error handling', () => {
    it('should return isError when testFlow throws', async () => {
      mockTestFlow.mockRejectedValue(new Error('Network timeout'))

      const result = await client.callTool({
        name: 'test_flow',
        arguments: {
          flow_id: 'myflow',
          output_map: { current: 'rec123', table_name: 'incident' },
        },
      })

      expect(result.isError).toBe(true)
      const text = (result.content as any[])[0].text
      expect(text).toContain('Error testing flow')
      expect(text).toContain('Network timeout')
    })

    it('should return isError when credentials fail', async () => {
      mockWithConnectionRetry.mockRejectedValue(new Error('No credentials found for alias: unknown'))

      const result = await client.callTool({
        name: 'test_flow',
        arguments: {
          instance: 'unknown',
          flow_id: 'myflow',
          output_map: {},
        },
      })

      expect(result.isError).toBe(true)
      const text = (result.content as any[])[0].text
      expect(text).toContain('No credentials found')
    })
  })
})

// ============================================================
// copy_flow
// ============================================================

describe('copy_flow tool', () => {
  let server: McpServer
  let client: Client

  beforeEach(async () => {
    jest.clearAllMocks()
    mockWithConnectionRetry.mockImplementation(async (_alias: any, operation: any) => {
      return operation({})
    })

    server = new McpServer({ name: "test-server", version: "1.0.0" })
    registerCopyFlowTool(server)

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await server.connect(serverTransport)

    client = new Client({ name: "test-client", version: "1.0.0" })
    await client.connect(clientTransport)
  })

  afterEach(async () => {
    await client.close()
    await server.close()
  })

  describe('tool registration', () => {
    it('should be listed as a registered tool', async () => {
      const { tools } = await client.listTools()
      expect(tools.map((t) => t.name)).toContain('copy_flow')
    })

    it('should have the expected input schema properties', async () => {
      const { tools } = await client.listTools()
      const tool = tools.find((t) => t.name === 'copy_flow')!
      const props = tool.inputSchema.properties!
      expect(props).toHaveProperty('instance')
      expect(props).toHaveProperty('source_flow_id')
      expect(props).toHaveProperty('name')
      expect(props).toHaveProperty('target_scope')
    })

    it('should require source_flow_id, name, and target_scope but not instance', async () => {
      const { tools } = await client.listTools()
      const tool = tools.find((t) => t.name === 'copy_flow')!
      expect(tool.inputSchema.required).toContain('source_flow_id')
      expect(tool.inputSchema.required).toContain('name')
      expect(tool.inputSchema.required).toContain('target_scope')
      expect(tool.inputSchema.required).not.toContain('instance')
    })
  })

  describe('execution', () => {
    it('should copy a flow and return the new sys_id with next-steps guidance', async () => {
      mockCopyFlow.mockResolvedValue({
        success: true,
        newFlowSysId: '887dda5583237210fdb8f7b6feaad32c',
      })

      const result = await client.callTool({
        name: 'copy_flow',
        arguments: {
          source_flow_id: 'e89e3ade731310108ef62d2b04f6a744',
          name: 'Copy of Change - Standard',
          target_scope: '4a5a6115402946939ee48e3fe80f60f8',
        },
      })

      expect(result.isError).toBeFalsy()
      const text = (result.content as any[])[0].text
      expect(text).toContain('=== Flow Copy Result ===')
      expect(text).toContain('Success: true')
      expect(text).toContain('New Flow sys_id: 887dda5583237210fdb8f7b6feaad32c')
      expect(text).toContain('draft/unpublished state')
      expect(text).toContain('now-sdk transform --flow 887dda5583237210fdb8f7b6feaad32c')
      expect(text).toContain('test_flow')
      expect(text).toContain('publish_flow')
    })

    it('should pass the instance alias to withConnectionRetry', async () => {
      mockCopyFlow.mockResolvedValue({ success: true, newFlowSysId: 'ae463bf4ff3d143cab0192352a65a4f5' })

      await client.callTool({
        name: 'copy_flow',
        arguments: {
          instance: 'dev224436',
          source_flow_id: 'e89e3ade731310108ef62d2b04f6a744',
          name: 'Copy of Change - Standard',
          target_scope: '4a5a6115402946939ee48e3fe80f60f8',
        },
      })

      expect(mockWithConnectionRetry).toHaveBeenCalledWith('dev224436', expect.any(Function))
    })

    it('should pass correct options to FlowManager.copyFlow', async () => {
      mockCopyFlow.mockResolvedValue({ success: true, newFlowSysId: '887dda5583237210fdb8f7b6feaad32c' })

      await client.callTool({
        name: 'copy_flow',
        arguments: {
          source_flow_id: 'e89e3ade731310108ef62d2b04f6a744',
          name: 'My Custom Copy',
          target_scope: '4a5a6115402946939ee48e3fe80f60f8',
        },
      })

      expect(mockCopyFlow).toHaveBeenCalledWith({
        sourceFlowId: 'e89e3ade731310108ef62d2b04f6a744',
        name: 'My Custom Copy',
        targetScope: '4a5a6115402946939ee48e3fe80f60f8',
      })
    })

    it('should include error code when non-zero', async () => {
      mockCopyFlow.mockResolvedValue({
        success: false,
        errorMessage: 'Source flow not found',
        errorCode: 404,
      })

      const result = await client.callTool({
        name: 'copy_flow',
        arguments: {
          source_flow_id: '00000000000000000000000000000000',
          name: 'Bad Copy',
          target_scope: '4a5a6115402946939ee48e3fe80f60f8',
        },
      })

      expect(result.isError).toBeFalsy()
      const text = (result.content as any[])[0].text
      expect(text).toContain('Success: false')
      expect(text).toContain('Error: Source flow not found')
      expect(text).toContain('Error Code: 404')
    })

    it('should show warning when success is true but no newFlowSysId is returned', async () => {
      mockCopyFlow.mockResolvedValue({ success: true })

      const result = await client.callTool({
        name: 'copy_flow',
        arguments: {
          source_flow_id: 'e89e3ade731310108ef62d2b04f6a744',
          name: 'Copy of Change - Standard',
          target_scope: '4a5a6115402946939ee48e3fe80f60f8',
        },
      })

      expect(result.isError).toBeFalsy()
      const text = (result.content as any[])[0].text
      expect(text).toContain('Success: true')
      expect(text).toContain('may not have completed successfully')
      expect(text).not.toContain('now-sdk transform')
    })
  })

  describe('error handling', () => {
    it('should return isError when copyFlow throws', async () => {
      mockCopyFlow.mockRejectedValue(new Error('Network timeout'))

      const result = await client.callTool({
        name: 'copy_flow',
        arguments: {
          source_flow_id: 'e89e3ade731310108ef62d2b04f6a744',
          name: 'My Copy',
          target_scope: '4a5a6115402946939ee48e3fe80f60f8',
        },
      })

      expect(result.isError).toBe(true)
      const text = (result.content as any[])[0].text
      expect(text).toContain('Error copying flow')
      expect(text).toContain('Network timeout')
    })

    it('should return isError when credentials fail', async () => {
      mockWithConnectionRetry.mockRejectedValue(new Error('No credentials found for alias: unknown'))

      const result = await client.callTool({
        name: 'copy_flow',
        arguments: {
          instance: 'unknown',
          source_flow_id: 'e89e3ade731310108ef62d2b04f6a744',
          name: 'My Copy',
          target_scope: '4a5a6115402946939ee48e3fe80f60f8',
        },
      })

      expect(result.isError).toBe(true)
      const text = (result.content as any[])[0].text
      expect(text).toContain('No credentials found')
    })
  })
})
