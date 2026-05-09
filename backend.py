from fastapi import FastAPI, UploadFile, File, Form, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pypdf import PdfReader
from typing import List, Optional
import uvicorn
import io
import httpx
import re

app = FastAPI()

# Allow CORS for local frontend testing
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"], 
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

OLLAMA_URL = "http://localhost:11434/api/generate"
MODEL_NAME = "gemma4:e4b"

@app.post("/chat")
async def chat_endpoint(
    text: Optional[str] = Form(""), 
    files: Optional[List[UploadFile]] = File(None)
):
    extracted_text = ""
    
    if files:
        for file in files:
            if file.filename.endswith(".pdf") or file.content_type == "application/pdf":
                try:
                    content = await file.read()
                    reader = PdfReader(io.BytesIO(content))
                    pdf_text = ""
                    for page in reader.pages:
                        page_text = page.extract_text()
                        if page_text:
                            pdf_text += page_text + "\n"
                    
                    # We feed the extracted text (capped to 15k chars to avoid huge context limits if needed)
                    extracted_text += f"\n--- START OF PDF: {file.filename} ---\n{pdf_text[:15000]}\n--- END OF PDF ---\n"
                except Exception as e:
                    print(f"Failed to read PDF {file.filename}: {e}")
            else:
                # Images/audio might not be natively supported by text-only gemma4 unless via an explicit visual model, 
                # but we will note it in the context for completeness or if it's a multimodal variant.
                extracted_text += f"\n[User attached a file: {file.filename} of type {file.content_type}]\n"

    # Construct prompt
    prompt = text or ""
    if extracted_text:
        prompt = f"Here is some attached file content for context:\n{extracted_text}\n\nUser query: {prompt}"
        
    if not prompt.strip():
        return {"response": "Please provide some text or a valid document.", "thinking": None}

    try:
        async with httpx.AsyncClient(timeout=300.0) as client:
            response = await client.post(OLLAMA_URL, json={
                "model": MODEL_NAME,
                "prompt": prompt,
                "stream": False
            })
            response.raise_for_status()
            data = response.json()
            full_response = data.get("response", "")
            
            # Gemma 4 often outputs <think>...</think> tags if it's a reasoning model.
            # Let's parse them out so they can be shown in the thinking block.
            thinking = None
            answer = full_response
            
            think_match = re.search(r'<think>(.*?)</think>', full_response, re.DOTALL | re.IGNORECASE)
            if think_match:
                thinking = think_match.group(1).strip()
                # Remove the think block from the answer
                answer = re.sub(r'<think>.*?</think>', '', full_response, flags=re.DOTALL | re.IGNORECASE).strip()
            elif "```think" in full_response:
                # Alternative thinking block format some models use
                think_match = re.search(r'```think(.*?)```', full_response, re.DOTALL | re.IGNORECASE)
                if think_match:
                    thinking = think_match.group(1).strip()
                    answer = re.sub(r'```think.*?```', '', full_response, flags=re.DOTALL | re.IGNORECASE).strip()
                
            return {
                "response": answer,
                "thinking": thinking
            }

    except httpx.ConnectError:
        return {
            "response": "Could not connect to Ollama. Please make sure Ollama is running and the model `gemma4:e4b` is downloaded.",
            "thinking": "Attempted to connect to http://localhost:11434 but connection failed."
        }
    except Exception as e:
        return {
            "response": f"An error occurred while talking to Ollama: {str(e)}",
            "thinking": "Error processing the request."
        }

if __name__ == "__main__":
    print(f"Starting Local Gemma 4 UI Backend, configured for {MODEL_NAME}...")
    uvicorn.run(app, host="0.0.0.0", port=8088)
