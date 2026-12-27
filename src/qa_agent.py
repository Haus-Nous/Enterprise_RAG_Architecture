"""
QA Agent
Focuses entirely on QA generation with strict citation enforcement using RAG.
Supports OpenRouter (cloud default when OPENROUTER_API_KEY is set), OpenAI,
and local Ollama as an offline fallback.
"""

import os
import time
import yaml
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from dotenv import load_dotenv
from langchain_core.messages import HumanMessage, SystemMessage

from rag_engine import RAGEngine
from data_models import Evidence

ROOT_DIR = Path(__file__).resolve().parent.parent
load_dotenv(ROOT_DIR / ".env")

OPENROUTER_DEFAULT_BASE_URL = "https://openrouter.ai/api/v1"
OPENROUTER_DEFAULT_MODEL = "openrouter/free"
OPENAI_DEFAULT_MODEL = "gpt-4o-mini"
OLLAMA_DEFAULT_BASE_URL = "http://localhost:11434"
OLLAMA_DEFAULT_MODEL = "llama3.2"

_PLACEHOLDER_KEYS = {
    "",
    "optional_local_key",
    "your_openai_api_key_here",
    "your_openrouter_api_key_here",
}


def _clean_api_key(value: Optional[str]) -> str:
    """Return stripped API key, or empty string if unset or a placeholder."""
    cleaned = (value or "").strip()
    if cleaned.lower() in _PLACEHOLDER_KEYS:
        return ""
    return cleaned


def resolve_llm_config(
    api_key: Optional[str] = None,
    model: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Resolve active LLM provider configuration using priority order:
      1. OPENROUTER_API_KEY -> OpenRouter (OpenAI-compatible endpoint)
      2. OPENAI_API_KEY     -> OpenAI
      3. Fallback           -> Local Ollama (100% offline)
    """
    openrouter_key = _clean_api_key(os.getenv("OPENROUTER_API_KEY"))
    if openrouter_key:
        selected_model = (
            model
            if model and model != OPENAI_DEFAULT_MODEL
            else (os.getenv("OPENROUTER_MODEL", "").strip() or OPENROUTER_DEFAULT_MODEL)
        )
        base_url = (
            os.getenv("OPENROUTER_BASE_URL", "").strip() or OPENROUTER_DEFAULT_BASE_URL
        )
        headers: Dict[str, str] = {}
        referer = (
            os.getenv("OPENROUTER_HTTP_REFERER")
            or os.getenv("OPENROUTER_SITE_URL")
            or ""
        ).strip()
        title = (
            os.getenv("OPENROUTER_X_TITLE")
            or os.getenv("OPENROUTER_APP_NAME")
            or "Enterprise RAG Architecture"
        ).strip()
        if referer:
            headers["HTTP-Referer"] = referer
        if title:
            headers["X-Title"] = title

        return {
            "provider": "openrouter",
            "model": selected_model,
            "api_key": openrouter_key,
            "base_url": base_url,
            "default_headers": headers,
        }

    openai_key = _clean_api_key(os.getenv("OPENAI_API_KEY")) or _clean_api_key(api_key)
    if openai_key:
        selected_model = (
            model
            if model
            else (os.getenv("OPENAI_MODEL", "").strip() or OPENAI_DEFAULT_MODEL)
        )
        return {
            "provider": "openai",
            "model": selected_model,
            "api_key": openai_key,
            "base_url": None,
            "default_headers": {},
        }

    ollama_model = (
        model
        if model and model != OPENAI_DEFAULT_MODEL
        else (os.getenv("OLLAMA_MODEL", "").strip() or OLLAMA_DEFAULT_MODEL)
    )
    ollama_base_url = (
        os.getenv("OLLAMA_BASE_URL", "").strip() or OLLAMA_DEFAULT_BASE_URL
    )
    return {
        "provider": "ollama",
        "model": ollama_model,
        "api_key": "",
        "base_url": ollama_base_url,
        "default_headers": {},
    }


def get_active_llm_info() -> Dict[str, str]:
    """Return non-sensitive metadata about the active LLM provider."""
    cfg = resolve_llm_config()
    return {
        "provider": cfg["provider"],
        "model": cfg["model"],
    }


def load_prompt(prompt_name: str, config_path: Optional[str] = None) -> str:
    """Load prompt from central YAML configuration"""
    path = Path(config_path) if config_path else ROOT_DIR / "prompts.yaml"
    try:
        with open(path, "r", encoding="utf-8") as f:
            config = yaml.safe_load(f)
            return config.get('system_prompts', {}).get(prompt_name, "")
    except Exception as e:
        print(f"Error loading prompt {prompt_name}: {e}")
        return ""


class AskMyDocsAgent:
    """Agent specialized in answering queries over domain documents"""

    def __init__(
        self,
        api_key: Optional[str] = None,
        model: Optional[str] = None,
        temperature: Optional[float] = None,
        verbose: bool = True
    ):
        config = resolve_llm_config(api_key=api_key, model=model)
        self.provider: str = config["provider"]
        self.model: str = config["model"]
        self.api_key: str = config["api_key"]
        self.base_url: Optional[str] = config["base_url"]
        self.temperature = (
            float(os.getenv("OPENAI_TEMPERATURE", "0.1"))
            if temperature is None
            else temperature
        )
        self.ollama_base_url = (
            os.getenv("OLLAMA_BASE_URL", "").strip() or OLLAMA_DEFAULT_BASE_URL
        )
        self.verbose = verbose

        if self.provider == "openrouter":
            from langchain_openai import ChatOpenAI

            llm_kwargs: Dict[str, Any] = {
                "model": self.model,
                "temperature": self.temperature,
                "api_key": self.api_key,
                "base_url": self.base_url,
            }
            if config["default_headers"]:
                llm_kwargs["default_headers"] = config["default_headers"]
            self.llm = ChatOpenAI(**llm_kwargs)
        elif self.provider == "openai":
            from langchain_openai import ChatOpenAI

            self.llm = ChatOpenAI(
                model=self.model,
                temperature=self.temperature,
                api_key=self.api_key,
            )
        else:
            # Offline fallback: Free Local LLM via Ollama
            try:
                from langchain_ollama import ChatOllama
            except ImportError:
                try:
                    from langchain_community.chat_models import ChatOllama
                except ImportError:
                    from langchain_classic.chat_models import ChatOllama

            self.llm = ChatOllama(
                model=self.model,
                temperature=self.temperature,
                base_url=self.ollama_base_url,
            )

        if self.verbose:
            print(f"🤖 QA Agent initialized with provider={self.provider}, model={self.model}")
        self.system_prompt_template = load_prompt('qa_agent')
        if not self.system_prompt_template:
            # Fallback if config isn't found
            self.system_prompt_template = (
                "You are a strict QA assistant. Answer only using the provided context.\n"
                "If the answer is not in the context, say 'I cannot answer this question based on the provided documents.'\n"
                "Always cite sources using bracketed numbers like [1] or [2].\n\nContext:\n{context}"
            )

    def format_evidence_for_prompt(self, evidence_list: List[Evidence]) -> str:
        """Format retrieved evidence for the LLM context"""
        formatted = []
        for i, e in enumerate(evidence_list, 1):
            source = e.source_file
            chunk_id = e.metadata.get("chunk_id", f"c{i}")
            page = e.metadata.get("page")
            page_label = f", page {page}" if page is not None else ""
            content = e.content.strip()
            formatted.append(
                f"[{i}] Source: {source} (chunk {chunk_id}{page_label})\n{content}\n"
            )
            
        return "\n".join(formatted)

    def answer_query(
        self,
        query: str,
        rag_engine: RAGEngine,
        top_k: int = 5
    ) -> Tuple[str, List[Evidence], float]:
        """
        Retrieves evidence and generates an answer, strictly declining if unsupported.
        """
        start_time = time.time()
        
        if self.verbose:
            print("\n" + "="*70)
            print(f"🤖 QA AGENT - Query: {query}")
            print("="*70)
            
        # 1. Retrieve evidence using hybrid search & cross-encoder
        evidence_list = rag_engine.retrieve_evidence(
            query=query,
            k=top_k,
            enhance_query=True
        )
        
        # 2. Format evidence (will be empty string if no evidence)
        context_text = self.format_evidence_for_prompt(evidence_list) if evidence_list else "No documents matched the query."
        
        # 3. Build Prompt
        system_prompt = self.system_prompt_template.format(context=context_text)
        
        messages = [
            SystemMessage(content=system_prompt),
            HumanMessage(content=f"Question: {query}")
        ]
        
        if self.verbose:
            print(f"🧠 Generating response using {len(evidence_list)} evidence chunks...")
            
        # 4. Generate Answer
        response = self.llm.invoke(messages)
        answer = response.content
        
        execution_time = time.time() - start_time
        
        if self.verbose:
            print(f"✅ Generated answer ({len(answer)} chars)")
            print(f"⏱️ Time: {execution_time:.2f}s")
            print("="*70)
            
        return answer, evidence_list, execution_time
