#!/bin/bash

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

echo -e "${GREEN}Starting MO Backend with ngrok tunnel...${NC}"

# Check if ngrok is installed
if ! command -v ngrok &> /dev/null; then
    echo -e "${RED}ngrok is not installed. Please install ngrok first.${NC}"
    echo "Visit: https://ngrok.com/download"
    exit 1
fi

# Check if Node.js is installed
if ! command -v node &> /dev/null; then
    echo -e "${RED}Node.js is not installed. Please install Node.js first.${NC}"
    exit 1
fi

# Install dependencies if node_modules doesn't exist
if [ ! -d "node_modules" ]; then
    echo -e "${YELLOW}Installing dependencies...${NC}"
    npm install
fi

# Start the Express server in background
echo -e "${YELLOW}Starting Express server on port 3000...${NC}"
npm start &
SERVER_PID=$!

# Wait a moment for server to start
sleep 3

# Start ngrok tunnel
echo -e "${YELLOW}Starting ngrok tunnel...${NC}"
ngrok http 3000 --config=ngrok.yml &
NGROK_PID=$!

# Wait a moment for ngrok to start
sleep 5

# Get the ngrok public URL
echo -e "${GREEN}Getting ngrok public URL...${NC}"
NGROK_URL=$(curl -s http://localhost:4040/api/tunnels | grep -o '"public_url":"[^"]*"' | grep https | head -1 | cut -d'"' -f4)

if [ ! -z "$NGROK_URL" ]; then
    echo -e "${GREEN}✅ ngrok tunnel established!${NC}"
    echo -e "${GREEN}Public URL: ${NGROK_URL}${NC}"
    echo -e "${GREEN}API Endpoint: ${NGROK_URL}/api/extract-emails${NC}"
    echo ""
    echo -e "${YELLOW}📋 Copy this URL for your Azure Logic App:${NC}"
    echo -e "${GREEN}${NGROK_URL}/api/extract-emails${NC}"
    echo ""
    echo -e "${YELLOW}To update your .env file automatically, run:${NC}"
    echo "echo 'NGROK_URL=${NGROK_URL}' >> .env"
else
    echo -e "${RED}❌ Failed to get ngrok URL${NC}"
    echo "Check ngrok status at: http://localhost:4040"
fi

echo ""
echo -e "${YELLOW}Press Ctrl+C to stop both server and ngrok tunnel${NC}"

# Function to cleanup on exit
cleanup() {
    echo -e "\n${YELLOW}Stopping services...${NC}"
    kill $SERVER_PID $NGROK_PID 2>/dev/null
    echo -e "${GREEN}Services stopped.${NC}"
    exit 0
}

# Set trap to cleanup on exit
trap cleanup SIGINT

# Keep script running
wait