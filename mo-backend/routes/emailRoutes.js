const express = require('express');
const axios = require('axios');
const { getMultiagentesClient } = require('../lib/multiagentesClient');
const router = express.Router();

// In-memory storage for extracted emails (in production, use a database)
let extractedEmails = [];
let emailIdCounter = 1;

// Async function to process email attachments through document ingestion
async function processEmailAttachments(emailId, files, emailSubject) {
  try {
    console.log(`Starting document processing for email ${emailId} with ${files.length} attachments`);
    
    const client = getMultiagentesClient();
    const results = [];
    
    // Find the email record
    const emailRecord = extractedEmails.find(e => e.id === emailId);
    if (!emailRecord) {
      console.error(`Email ${emailId} not found for document processing`);
      return;
    }
    
    // Update email with processing status
    emailRecord.documentProcessing = {
      status: 'processing',
      startTime: new Date().toISOString(),
      filesCount: files.length,
      results: []
    };
    
    // Process each attachment
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      
      try {
        console.log(`Processing attachment ${i + 1}/${files.length}: ${file.originalname}`);
        
        // Convert file to format expected by multiagentes-mo
        const fileData = {
          filename: file.originalname,
          content: file.buffer.toString('base64'),
          mimetype: file.mimetype,
          size: file.size
        };
        
        // Upload to multiagentes-mo
        const uploadResult = await client.uploadDocument(fileData);
        
        results.push({
          filename: file.originalname,
          status: 'success',
          result: uploadResult
        });
        
        console.log(`Successfully processed attachment: ${file.originalname}`);
        
      } catch (fileError) {
        console.error(`Error processing attachment ${file.originalname}:`, fileError.message);
        results.push({
          filename: file.originalname,
          status: 'error',
          error: fileError.message
        });
      }
    }
    
    // Trigger document processing in multiagentes-mo
    try {
      await client.processExistingDocuments({
        clean_existing: false,
        chunk_size: 1000,
        excel_rows_per_chunk: 10,
        pdf_pages_per_chunk: 2
      });
      console.log('Document processing triggered successfully');
    } catch (processError) {
      console.error('Error triggering document processing:', processError.message);
    }
    
    // Update email record with final results
    emailRecord.documentProcessing = {
      status: 'completed',
      startTime: emailRecord.documentProcessing.startTime,
      endTime: new Date().toISOString(),
      filesCount: files.length,
      results: results,
      successCount: results.filter(r => r.status === 'success').length,
      errorCount: results.filter(r => r.status === 'error').length
    };
    
    console.log(`Document processing completed for email ${emailId}. Success: ${emailRecord.documentProcessing.successCount}, Errors: ${emailRecord.documentProcessing.errorCount}`);
    
  } catch (error) {
    console.error(`Failed to process documents for email ${emailId}:`, error.message);
    
    // Update email record with error status
    const emailRecord = extractedEmails.find(e => e.id === emailId);
    if (emailRecord && emailRecord.documentProcessing) {
      emailRecord.documentProcessing.status = 'failed';
      emailRecord.documentProcessing.endTime = new Date().toISOString();
      emailRecord.documentProcessing.error = error.message;
    }
  }
}

// POST /api/extract-emails - Main endpoint for email extraction
router.post('/extract-emails', (req, res) => {
  // Use multer middleware for this specific route
  req.upload.any()(req, res, async (err) => {
    if (err) {
      console.error('Multer error:', err);
      return res.status(400).json({
        success: false,
        message: 'Error processing files',
        error: err.message
      });
    }

    try {
      // Handle both multipart form data and direct JSON from Logic App
      let emailBody, emailSubject, emailTo, files = [];
      
      if (req.body.emailBody && req.body.emailSubject) {
        // Direct JSON from Logic App
        emailBody = req.body.emailBody;
        emailSubject = req.body.emailSubject;
        emailTo = req.body.emailTo;
        
        // Handle multipart files from Logic App format
        if (req.body.$multipart && Array.isArray(req.body.$multipart)) {
          files = req.body.$multipart.map(file => ({
            originalname: file.headers && file.headers['Content-Disposition'] 
              ? file.headers['Content-Disposition'].match(/filename="([^"]+)"/)?.[1] || 'unknown'
              : 'unknown',
            mimetype: file.headers && file.headers['Content-Type'] || 'application/octet-stream',
            size: file.body ? Buffer.byteLength(file.body) : 0
          }));
        }
      } else {
        // Standard multipart form data
        emailBody = req.body.emailBody;
        emailSubject = req.body.emailSubject;
        emailTo = req.body.emailTo;
        files = req.files || [];
      }

      // Validate required fields
      if (!emailBody || !emailSubject) {
        return res.status(400).json({
          success: false,
          message: 'Missing required fields: emailBody and emailSubject are required'
        });
      }
      
      // If emailTo is missing, use a default or extract from emailBody
      if (!emailTo) {
        emailTo = 'Unknown recipient';
      }

      console.log('Processing email extraction request:', {
        emailSubject,
        emailTo,
        emailBodyLength: emailBody.length,
        filesCount: files.length,
        requestType: req.body.$multipart ? 'Logic App JSON' : 'Form Data'
      });

      // Prepare multipart data for Azure Logic App
      const multipartArray = files.map(file => ({
        filename: file.originalname,
        contentType: file.mimetype,
        data: file.buffer ? file.buffer.toString('base64') : 'no-data'
      }));

      // Prepare payload for Azure Logic App
      const azurePayload = {
        "$multipart": multipartArray.length > 0 ? multipartArray : "MultipartArray",
        "emailBody": emailBody,
        "emailSubject": emailSubject,
        "emailTo": emailTo
      };

      // Check if Azure Logic App URL is configured
      if (!process.env.AZURE_LOGIC_APP_URL || process.env.AZURE_LOGIC_APP_URL === 'your_azure_logic_app_endpoint_here') {
        console.warn('Azure Logic App URL not configured, returning mock response');
        
        // Store mock email for testing
        const mockExtractedEmail = {
          id: emailIdCounter++,
          subject: emailSubject,
          to: emailTo,
          body: emailBody,
          attachments: files.map(f => ({ name: f.originalname, size: f.size, type: f.mimetype })),
          extractedData: {
            message: 'Mock response - Azure Logic App URL not configured',
            processedEmails: 1,
            extractedData: {
              subject: emailSubject,
              to: emailTo,
              bodyPreview: emailBody.substring(0, 100) + '...',
              attachments: files.length
            }
          },
          timestamp: new Date().toISOString(),
          source: 'Mock (Testing)',
          documentProcessing: null // Will be populated after document ingestion
        };
        extractedEmails.push(mockExtractedEmail);
        
        // Process attachments if present
        if (files.length > 0) {
          processEmailAttachments(mockExtractedEmail.id, files, emailSubject);
        }
        
        return res.json({
          success: true,
          data: mockExtractedEmail.extractedData,
          message: 'Emails processed successfully (mock mode)',
          emailId: mockExtractedEmail.id
        });
      }

      // Make HTTP request to Azure Logic App
      console.log('Calling Azure Logic App at:', process.env.AZURE_LOGIC_APP_URL);
      
      const azureResponse = await axios.post(process.env.AZURE_LOGIC_APP_URL, azurePayload, {
        headers: {
          'Content-Type': 'application/json'
        },
        timeout: 30000 // 30 seconds timeout
      });

      console.log('Azure Logic App response received:', {
        status: azureResponse.status,
        statusText: azureResponse.statusText
      });

      // Store the extracted email
      const extractedEmail = {
        id: emailIdCounter++,
        subject: emailSubject,
        to: emailTo,
        body: emailBody,
        attachments: files.map(f => ({ name: f.originalname, size: f.size, type: f.mimetype })),
        extractedData: azureResponse.data,
        timestamp: new Date().toISOString(),
        source: 'Azure Logic App',
        documentProcessing: null // Will be populated after document ingestion
      };
      extractedEmails.push(extractedEmail);
      console.log('Email stored with ID:', extractedEmail.id);
      
      // Process attachments if present
      if (files.length > 0) {
        processEmailAttachments(extractedEmail.id, files, emailSubject);
      }

      // Return success response
      res.json({
        success: true,
        data: azureResponse.data,
        message: 'Emails extracted successfully',
        emailId: extractedEmail.id
      });

    } catch (error) {
      console.error('Error processing email extraction:', error);

      // Handle different types of errors
      if (error.code === 'ECONNREFUSED') {
        return res.status(503).json({
          success: false,
          message: 'Unable to connect to Azure Logic App. Please check your configuration.',
          error: 'Connection refused'
        });
      }

      if (error.code === 'ETIMEDOUT') {
        return res.status(504).json({
          success: false,
          message: 'Request to Azure Logic App timed out. Please try again.',
          error: 'Timeout'
        });
      }

      if (error.response) {
        // Azure Logic App returned an error response
        console.error('Azure Logic App error response:', {
          status: error.response.status,
          statusText: error.response.statusText,
          data: error.response.data
        });

        return res.status(error.response.status || 500).json({
          success: false,
          message: 'Azure Logic App returned an error',
          error: error.response.data || 'Unknown error from Azure Logic App'
        });
      }

      // Generic error
      res.status(500).json({
        success: false,
        message: 'Internal server error while processing email extraction',
        error: process.env.NODE_ENV === 'development' ? error.message : 'Something went wrong'
      });
    }
  });
});

// GET /api/emails - Retrieve all extracted emails
router.get('/emails', (req, res) => {
  const { search, page = 1, limit = 10 } = req.query;
  
  let filteredEmails = extractedEmails;
  
  // Apply search filter if provided
  if (search) {
    const searchTerm = search.toLowerCase();
    filteredEmails = extractedEmails.filter(email => 
      email.subject.toLowerCase().includes(searchTerm) ||
      email.to.toLowerCase().includes(searchTerm) ||
      email.body.toLowerCase().includes(searchTerm)
    );
  }
  
  // Apply pagination
  const startIndex = (page - 1) * limit;
  const endIndex = startIndex + parseInt(limit);
  const paginatedEmails = filteredEmails.slice(startIndex, endIndex);
  
  res.json({
    success: true,
    data: paginatedEmails,
    pagination: {
      current: parseInt(page),
      total: Math.ceil(filteredEmails.length / limit),
      count: paginatedEmails.length,
      totalEmails: filteredEmails.length
    },
    message: `Retrieved ${paginatedEmails.length} emails`
  });
});

// GET /api/emails/:id - Get specific email by ID
router.get('/emails/:id', (req, res) => {
  const emailId = parseInt(req.params.id);
  const email = extractedEmails.find(e => e.id === emailId);
  
  if (!email) {
    return res.status(404).json({
      success: false,
      message: 'Email not found'
    });
  }
  
  res.json({
    success: true,
    data: email,
    message: 'Email retrieved successfully'
  });
});

// DELETE /api/emails/:id - Delete specific email
router.delete('/emails/:id', (req, res) => {
  const emailId = parseInt(req.params.id);
  const emailIndex = extractedEmails.findIndex(e => e.id === emailId);
  
  if (emailIndex === -1) {
    return res.status(404).json({
      success: false,
      message: 'Email not found'
    });
  }
  
  extractedEmails.splice(emailIndex, 1);
  
  res.json({
    success: true,
    message: 'Email deleted successfully'
  });
});

// GET /api/status - Check service status
router.get('/status', (req, res) => {
  res.json({
    success: true,
    status: 'active',
    azureLogicAppConfigured: !!(process.env.AZURE_LOGIC_APP_URL && process.env.AZURE_LOGIC_APP_URL !== 'your_azure_logic_app_endpoint_here'),
    ngrokConfigured: !!(process.env.NGROK_URL && process.env.NGROK_URL !== 'your_ngrok_url_here'),
    emailsCount: extractedEmails.length,
    timestamp: new Date().toISOString()
  });
});

// POST /api/test-email-with-attachments - Test endpoint to simulate Logic App email with attachments
router.post('/test-email-with-attachments', (req, res) => {
  req.upload.any()(req, res, async (err) => {
    if (err) {
      console.error('Multer error:', err);
      return res.status(400).json({
        success: false,
        message: 'Error processing files',
        error: err.message
      });
    }

    try {
      // Create test email data
      const testEmailSubject = req.body.subject || 'Test Insurance Submission - Policy Application';
      const testEmailTo = req.body.to || 'underwriter@insurance.com';
      const testEmailBody = req.body.body || `
Dear Underwriting Team,

Please find attached the insurance submission documents for our client TechCorp Solutions Inc.

This submission includes:
- Policy application form
- Financial statements
- Risk assessment documents
- Previous claims history

The client is requesting:
- General Liability: $2,000,000
- Professional Liability: $1,000,000
- Cyber Liability: $500,000

Please review and provide a quote at your earliest convenience.

Best regards,
John Smith
Senior Insurance Broker
`;

      const files = req.files || [];
      
      console.log('Processing test email with attachments:', {
        subject: testEmailSubject,
        to: testEmailTo,
        bodyLength: testEmailBody.length,
        attachmentsCount: files.length,
        attachments: files.map(f => ({ name: f.originalname, size: f.size, type: f.mimetype }))
      });

      // Store test email
      const testExtractedEmail = {
        id: emailIdCounter++,
        subject: testEmailSubject,
        to: testEmailTo,
        body: testEmailBody,
        attachments: files.map(f => ({ name: f.originalname, size: f.size, type: f.mimetype })),
        extractedData: {
          message: 'Test email processed successfully',
          processedEmails: 1,
          extractedData: {
            subject: testEmailSubject,
            to: testEmailTo,
            bodyPreview: testEmailBody.substring(0, 150) + '...',
            attachments: files.length,
            clientInfo: {
              company: 'TechCorp Solutions Inc.',
              industry: 'Software Development',
              requestedCoverage: ['General Liability', 'Professional Liability', 'Cyber Liability']
            }
          }
        },
        timestamp: new Date().toISOString(),
        source: 'Test Endpoint',
        documentProcessing: null
      };
      
      extractedEmails.push(testExtractedEmail);
      console.log('Test email stored with ID:', testExtractedEmail.id);

      // Process attachments if present
      if (files.length > 0) {
        processEmailAttachments(testExtractedEmail.id, files, testEmailSubject);
        
        return res.json({
          success: true,
          data: testExtractedEmail.extractedData,
          message: `Test email processed with ${files.length} attachments. Document processing started.`,
          emailId: testExtractedEmail.id,
          documentProcessingStarted: true
        });
      } else {
        return res.json({
          success: true,
          data: testExtractedEmail.extractedData,
          message: 'Test email processed (no attachments)',
          emailId: testExtractedEmail.id,
          documentProcessingStarted: false
        });
      }

    } catch (error) {
      console.error('Error processing test email:', error);
      res.status(500).json({
        success: false,
        message: 'Failed to process test email',
        error: process.env.NODE_ENV === 'development' ? error.message : 'Internal server error'
      });
    }
  });
});

// GET /api/emails/:id/documents - Get document processing status and chat capability for specific email
router.get('/emails/:id/documents', async (req, res) => {
  try {
    const emailId = parseInt(req.params.id);
    const email = extractedEmails.find(e => e.id === emailId);
    
    if (!email) {
      return res.status(404).json({
        success: false,
        message: 'Email not found'
      });
    }
    
    // Get document processing status
    const documentStatus = email.documentProcessing || {
      status: 'not_started',
      message: 'No documents to process'
    };
    
    // If documents were processed successfully, check if they're available for chat
    let documentsAvailable = false;
    let documentsCount = 0;
    
    if (documentStatus.status === 'completed' && documentStatus.successCount > 0) {
      try {
        const client = getMultiagentesClient();
        const documents = await client.listDocuments();
        documentsAvailable = Array.isArray(documents) && documents.length > 0;
        documentsCount = documentsAvailable ? documents.length : 0;
      } catch (error) {
        console.error('Error checking available documents:', error.message);
      }
    }
    
    res.json({
      success: true,
      data: {
        emailId: emailId,
        subject: email.subject,
        attachments: email.attachments,
        documentProcessing: documentStatus,
        documentsAvailable,
        documentsCount,
        canChat: documentsAvailable
      }
    });
    
  } catch (error) {
    console.error('Error getting email documents status:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to get document status',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

// POST /api/emails/:id/chat - Chat with documents from specific email
router.post('/emails/:id/chat', async (req, res) => {
  try {
    const emailId = parseInt(req.params.id);
    const { message, session_id } = req.body;
    
    const email = extractedEmails.find(e => e.id === emailId);
    
    if (!email) {
      return res.status(404).json({
        success: false,
        message: 'Email not found'
      });
    }
    
    if (!message) {
      return res.status(400).json({
        success: false,
        message: 'Message is required'
      });
    }
    
    // Check if documents are available
    if (!email.documentProcessing || email.documentProcessing.status !== 'completed') {
      return res.status(400).json({
        success: false,
        message: 'Documents from this email are not yet processed or failed to process'
      });
    }
    
    // Add context about the email to the message
    const contextualMessage = `Based on the documents from email "${email.subject}" sent to ${email.to}: ${message}`;
    
    try {
      const client = getMultiagentesClient();
      const chatResponse = await client.chat(contextualMessage, session_id);
      
      res.json({
        success: true,
        data: {
          ...chatResponse,
          emailContext: {
            emailId: emailId,
            subject: email.subject,
            attachments: email.attachments
          }
        }
      });
      
    } catch (chatError) {
      console.error('Chat error:', chatError);
      
      // Fallback response
      res.json({
        success: true,
        data: {
          message: "I'm sorry, I'm currently unable to analyze the documents from this email. The document analysis service may be temporarily unavailable.",
          session_id: session_id || 'fallback-session',
          sources: [],
          tools_used: [],
          metadata: { error: 'service_unavailable' },
          emailContext: {
            emailId: emailId,
            subject: email.subject,
            attachments: email.attachments
          }
        }
      });
    }
    
  } catch (error) {
    console.error('Error in email chat:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to process chat request',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
});

module.exports = router;