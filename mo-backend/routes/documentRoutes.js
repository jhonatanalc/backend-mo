const express = require('express');
const multer = require('multer');
const { getMultiagentesClient } = require('../lib/multiagentesClient');
const router = express.Router();

// Configure multer for file uploads
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 50 * 1024 * 1024, // 50MB limit for documents
  },
  fileFilter: (req, file, cb) => {
    // Allow common document types
    const allowedTypes = [
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/msword',
      'application/vnd.ms-excel',
      'text/plain',
      'text/markdown',
      'image/png',
      'image/jpeg',
      'image/jpg'
    ];
    
    if (allowedTypes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error(`File type ${file.mimetype} not supported`), false);
    }
  }
});

// In-memory storage for document processing status
let documentProcessingStatus = [];
let statusIdCounter = 1;

// Get multiagentes client instance
const getClient = () => getMultiagentesClient();

// POST /api/documents/ingest - Process documents from Logic App
router.post('/ingest', upload.array('files'), async (req, res) => {
  try {
    const files = req.files;
    const { source = 'Logic App', metadata = {} } = req.body;

    if (!files || files.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No files provided for processing'
      });
    }

    // Create processing status record
    const statusId = statusIdCounter++;
    const processingRecord = {
      id: statusId,
      status: 'processing',
      files: files.map(f => ({ name: f.originalname, size: f.size, type: f.mimetype })),
      startTime: new Date().toISOString(),
      source,
      metadata: typeof metadata === 'string' ? JSON.parse(metadata) : metadata,
      progress: 0,
      results: []
    };
    documentProcessingStatus.push(processingRecord);

    // Process files asynchronously
    processDocumentsAsync(statusId, files, source, metadata);

    res.json({
      success: true,
      message: 'Document processing started',
      statusId,
      filesCount: files.length
    });

  } catch (error) {
    console.error('Document ingestion error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to start document processing',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// Async function to process documents
async function processDocumentsAsync(statusId, files, source, metadata) {
  const processingRecord = documentProcessingStatus.find(r => r.id === statusId);
  if (!processingRecord) return;

  try {
    const results = [];
    
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      processingRecord.progress = Math.round(((i + 1) / files.length) * 100);
      
      try {
        // Convert file buffer to base64 for multiagentes API
        const fileData = {
          filename: file.originalname,
          content: file.buffer.toString('base64'),
          mimetype: file.mimetype,
          size: file.size
        };

        // Call multiagentes-mo upload endpoint
        const client = getClient();
        const uploadResult = await client.uploadDocument(fileData);
        
        results.push({
          filename: file.originalname,
          status: 'success',
          result: uploadResult
        });

      } catch (fileError) {
        results.push({
          filename: file.originalname,
          status: 'error',
          error: fileError.message
        });
      }
    }

    // Update processing record with results
    processingRecord.status = 'completed';
    processingRecord.endTime = new Date().toISOString();
    processingRecord.results = results;
    processingRecord.progress = 100;

    // Trigger document processing in multiagentes-mo immediately
    try {
      const client = getClient();
      console.log('🔄 Triggering automatic document ingestion...');
      
      await client.processExistingDocuments({
        clean_existing: false,
        chunk_size: 800,
        excel_rows_per_chunk: 10,
        pdf_pages_per_chunk: 2
      });
      
      console.log('✅ Document ingestion triggered successfully');
    } catch (processError) {
      console.error('❌ Error triggering document ingestion:', processError.message);
      // Continue despite ingestion error
    }

  } catch (error) {
    processingRecord.status = 'failed';
    processingRecord.endTime = new Date().toISOString();
    processingRecord.error = error.message;
  }
}

// GET /api/documents/status/:statusId - Get processing status
router.get('/status/:statusId', (req, res) => {
  try {
    const statusId = parseInt(req.params.statusId);
    const processingRecord = documentProcessingStatus.find(r => r.id === statusId);

    if (!processingRecord) {
      return res.status(404).json({
        success: false,
        message: 'Processing status not found'
      });
    }

    res.json({
      success: true,
      data: processingRecord
    });

  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to get processing status',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// GET /api/documents/status - Get all processing statuses
router.get('/status', (req, res) => {
  try {
    const { limit = 50, offset = 0 } = req.query;
    const startIndex = parseInt(offset);
    const endIndex = startIndex + parseInt(limit);
    
    const paginatedResults = documentProcessingStatus
      .sort((a, b) => new Date(b.startTime) - new Date(a.startTime))
      .slice(startIndex, endIndex);

    res.json({
      success: true,
      data: paginatedResults,
      pagination: {
        total: documentProcessingStatus.length,
        offset: startIndex,
        limit: parseInt(limit)
      }
    });

  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to get processing statuses',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// POST /api/documents/chat - Chat with documents using RAG
router.post('/chat', async (req, res) => {
  try {
    const { message, session_id } = req.body;

    if (!message) {
      return res.status(400).json({
        success: false,
        message: 'Message is required'
      });
    }

    // Call multiagentes-mo chat endpoint
    const client = getClient();
    const chatResponse = await client.chat(message, session_id);

    res.json({
      success: true,
      data: chatResponse
    });

  } catch (error) {
    console.error('Document chat error:', error);
    
    // Fallback response when multiagentes service is unavailable
    if (error.message.includes('not available')) {
      res.json({
        success: true,
        data: {
          message: "I'm sorry, the document analysis service is currently unavailable. Please try again later.",
          session_id: req.body.session_id || 'mock-session',
          sources: [],
          tools_used: [],
          metadata: { error: 'service_unavailable' }
        }
      });
    } else {
      res.status(500).json({
        success: false,
        message: 'Failed to process chat request',
        error: process.env.NODE_ENV === 'development' ? error.message : undefined
      });
    }
  }
});

// POST /api/documents/chat/stream - Streaming chat with documents
router.post('/chat/stream', async (req, res) => {
  try {
    const { message, session_id } = req.body;

    if (!message) {
      return res.status(400).json({
        success: false,
        message: 'Message is required'
      });
    }

    // Set up Server-Sent Events
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Cache-Control'
    });

    try {
      // Call multiagentes-mo streaming endpoint
      const client = getClient();
      const streamResponse = await client.streamingChat(message, session_id);

      // Forward the stream
      streamResponse.data.on('data', (chunk) => {
        res.write(chunk);
      });

      streamResponse.data.on('end', () => {
        res.end();
      });

      streamResponse.data.on('error', (error) => {
        console.error('Stream error:', error);
        res.write(`data: {"error": "Stream error occurred"}\n\n`);
        res.end();
      });

    } catch (streamError) {
      // Fallback for streaming errors
      res.write(`data: {"type": "text", "text": "I'm sorry, the document analysis service is currently unavailable. Please try again later."}\n\n`);
      res.write(`data: {"type": "end"}\n\n`);
      res.end();
    }

  } catch (error) {
    console.error('Stream setup error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to setup streaming chat',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// POST /api/documents/search - Search documents using hybrid search
router.post('/search', async (req, res) => {
  try {
    const { query, search_type = 'hybrid', limit = 10 } = req.body;

    if (!query) {
      return res.status(400).json({
        success: false,
        message: 'Query is required'
      });
    }

    const client = getClient();
    let searchResults;
    
    switch (search_type) {
      case 'vector':
        searchResults = await client.vectorSearch(query, limit);
        break;
      case 'graph':
        searchResults = await client.graphSearch(query, limit);
        break;
      default:
        searchResults = await client.hybridSearch(query, limit);
    }

    res.json({
      success: true,
      data: searchResults,
      metadata: {
        query,
        search_type,
        limit
      }
    });

  } catch (error) {
    console.error('Document search error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to search documents',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// GET /api/documents - Get processed documents
router.get('/', async (req, res) => {
  try {
    const client = getClient();
    const documents = await client.listDocuments();
    
    res.json({
      success: true,
      data: documents
    });

  } catch (error) {
    console.error('Get documents error:', error);
    
    // Fallback response
    res.json({
      success: true,
      data: [],
      message: 'Document service currently unavailable'
    });
  }
});

// GET /api/documents/health - Health check for document service
router.get('/health', async (req, res) => {
  try {
    const client = getClient();
    const healthCheck = await client.healthCheck();
    
    res.json({
      success: true,
      message: 'Document service is healthy',
      data: healthCheck
    });

  } catch (error) {
    res.status(503).json({
      success: false,
      message: 'Document service is unavailable',
      error: error.message
    });
  }
});

module.exports = router;