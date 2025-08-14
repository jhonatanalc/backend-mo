const axios = require('axios');

class MultiagentesClient {
  constructor(baseURL = process.env.MULTIAGENTES_URL || 'http://localhost:8058') {
    this.baseURL = baseURL;
    this.client = axios.create({
      baseURL,
      timeout: 120000, // 2 minutes default timeout
      headers: {
        'Content-Type': 'application/json'
      }
    });

    // Request interceptor for logging
    this.client.interceptors.request.use(
      (config) => {
        console.log(`[MultiagentesClient] ${config.method?.toUpperCase()} ${config.url}`);
        return config;
      },
      (error) => {
        console.error('[MultiagentesClient] Request error:', error.message);
        return Promise.reject(error);
      }
    );

    // Response interceptor for error handling
    this.client.interceptors.response.use(
      (response) => {
        return response;
      },
      (error) => {
        const errorMessage = this.handleError(error);
        console.error('[MultiagentesClient] Response error:', errorMessage);
        return Promise.reject(new Error(errorMessage));
      }
    );
  }

  handleError(error) {
    if (error.code === 'ECONNREFUSED') {
      return 'Multiagentes service is not available. Please ensure the service is running.';
    } else if (error.code === 'ECONNABORTED') {
      return 'Request timeout. Document processing may take longer than expected.';
    } else if (error.response) {
      const status = error.response.status;
      const message = error.response.data?.message || error.response.data?.detail || 'Unknown error';
      return `Multiagentes API error (${status}): ${message}`;
    } else if (error.request) {
      return 'No response received from Multiagentes service';
    } else {
      return `Network error: ${error.message}`;
    }
  }

  // Health check
  async healthCheck() {
    try {
      const response = await this.client.get('/health');
      return response.data;
    } catch (error) {
      throw error;
    }
  }

  // Document upload
  async uploadDocument(fileData) {
    try {
      const response = await this.client.post('/documents/upload', fileData);
      return response.data;
    } catch (error) {
      throw error;
    }
  }

  // Process existing documents
  async processExistingDocuments(options = {}) {
    const defaultOptions = {
      clean_existing: false,
      chunk_size: 1000,
      excel_rows_per_chunk: 10,
      pdf_pages_per_chunk: 2
    };

    try {
      const response = await this.client.post('/documents/process-existing', {
        ...defaultOptions,
        ...options
      });
      return response.data;
    } catch (error) {
      throw error;
    }
  }

  // Get processing status
  async getDocumentStatus() {
    try {
      const response = await this.client.get('/documents/status');
      return response.data;
    } catch (error) {
      throw error;
    }
  }

  // List documents
  async listDocuments() {
    try {
      const response = await this.client.get('/documents');
      return response.data;
    } catch (error) {
      throw error;
    }
  }

  // Chat with documents
  async chat(message, sessionId = null) {
    try {
      const response = await this.client.post('/chat', {
        message,
        session_id: sessionId
      });
      return response.data;
    } catch (error) {
      throw error;
    }
  }

  // Streaming chat with documents
  async streamingChat(message, sessionId = null) {
    try {
      const response = await this.client.post('/chat/stream', {
        message,
        session_id: sessionId
      }, {
        responseType: 'stream'
      });
      return response;
    } catch (error) {
      throw error;
    }
  }

  // Vector search
  async vectorSearch(query, limit = 10) {
    try {
      const response = await this.client.post('/search/vector', {
        query,
        limit
      });
      return response.data;
    } catch (error) {
      throw error;
    }
  }

  // Graph search
  async graphSearch(query, limit = 10) {
    try {
      const response = await this.client.post('/search/graph', {
        query,
        limit
      });
      return response.data;
    } catch (error) {
      throw error;
    }
  }

  // Hybrid search
  async hybridSearch(query, limit = 10) {
    try {
      const response = await this.client.post('/search/hybrid', {
        query,
        limit
      });
      return response.data;
    } catch (error) {
      throw error;
    }
  }

  // Get session information
  async getSession(sessionId) {
    try {
      const response = await this.client.get(`/sessions/${sessionId}`);
      return response.data;
    } catch (error) {
      throw error;
    }
  }

  // Simple query extraction
  async extractQuery() {
    try {
      const response = await this.client.get('/extract');
      return response.data;
    } catch (error) {
      throw error;
    }
  }
}

// Singleton instance
let multiagentesClient = null;

function getMultiagentesClient() {
  if (!multiagentesClient) {
    multiagentesClient = new MultiagentesClient();
  }
  return multiagentesClient;
}

module.exports = {
  MultiagentesClient,
  getMultiagentesClient
};