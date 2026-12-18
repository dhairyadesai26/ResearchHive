import { useState, useCallback, useRef } from 'react';

import { waitForBackend, researchEvents } from './researchTransport';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:8000';

const STEP_ORDER = ['search', 'reader', 'writer', 'critic'];

export function useResearch(session) {
  const [status, setStatus] = useState('idle');
  const [currentStep, setCurrentStep] = useState(null);
  const [steps, setSteps] = useState({
    search:  { status: 'waiting', title: 'Search Agent',  message: '', content: '' },
    reader:  { status: 'waiting', title: 'Reader Agent',  message: '', content: '' },
    writer:  { status: 'waiting', title: 'Writer Agent',  message: '', content: '' },
    critic:  { status: 'waiting', title: 'Critic Agent',  message: '', content: '' },
  });
  const [report, setReport] = useState('');
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState(null);
  const [topic, setTopic] = useState('');
  const [history, setHistory] = useState([]);
  const requestRef = useRef(null);

  const resetState = () => {
    setSteps({
      search:  { status: 'waiting', title: 'Search Agent',  message: '', content: '' },
      reader:  { status: 'waiting', title: 'Reader Agent',  message: '', content: '' },
      writer:  { status: 'waiting', title: 'Writer Agent',  message: '', content: '' },
      critic:  { status: 'waiting', title: 'Critic Agent',  message: '', content: '' },
    });
    setReport('');
    setFeedback('');
    setError(null);
    setCurrentStep(null);
  };

  const startResearch = useCallback(async (researchTopic) => {
    if (!researchTopic?.trim()) return;

    resetState();
    setTopic(researchTopic);
    setStatus('running');

    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    const { signal } = controller;

    try {
      await waitForBackend(API_BASE, signal);
      const response = await fetch(`${API_BASE}/api/research`, {
        method: 'POST',
        signal,
        headers: { 
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session?.access_token}`
        },
        body: JSON.stringify({ topic: researchTopic }),
      });

      if (!response.ok) {
        let errorMessage = `Server error: ${response.status}`;
        try {
          const errData = await response.json();
          if (errData && errData.detail) {
            errorMessage += ` - ${errData.detail}`;
          }
        } catch {
          // Keep the HTTP status when the response isn't JSON.
        }
        throw new Error(errorMessage);
      }

      const { run_id } = await response.json();

      const url = `${API_BASE}/api/research/${run_id}/stream`;
      for await (const data of researchEvents(url, session?.access_token, signal)) {
        switch (data.type) {
          case 'step_start':
            setCurrentStep(data.step);
            setSteps((prev) => ({
              ...prev,
              [data.step]: {
                ...prev[data.step],
                status: 'running',
                title: data.title || prev[data.step].title,
                message: data.message || '',
              },
            }));
            break;

          case 'step_result':
            setSteps((prev) => ({
              ...prev,
              [data.step]: {
                ...prev[data.step],
                status: 'completed',
                content: data.content || '',
              },
            }));
            break;

          case 'report':
            setReport(data.content || '');
            break;

          case 'feedback':
            setFeedback(data.content || '');
            break;

          case 'complete':
            setStatus('completed');
            setCurrentStep(null);
            return;

          case 'error':
            setError(data.message || 'An unknown error occurred');
            setStatus('error');
            if (data.step) {
              setSteps((prev) => ({
                ...prev,
                [data.step]: {
                  ...prev[data.step],
                  status: 'error',
                  message: data.message || '',
                },
              }));
            }
            return;

          default:
            break;
        }
      }
    } catch (err) {
      if (signal.aborted) return;
      setError(err.message || 'Failed to connect to server');
      setStatus('error');
    }
  }, [session]);

  const cancelResearch = useCallback(() => {
    if (requestRef.current) {
      requestRef.current.abort();
    }
    setStatus('idle');
    resetState();
  }, []);

  const startNewResearch = useCallback(() => {
    cancelResearch();
  }, [cancelResearch]);

  const fetchHistory = useCallback(async () => {
    if (!session) return;
    try {
      const response = await fetch(`${API_BASE}/api/research`, {
        headers: { 'Authorization': `Bearer ${session.access_token}` }
      });
      if (response.ok) {
        const data = await response.json();
        setHistory(data.runs || []);
      }
    } catch (err) {
      console.error('Failed to fetch history:', err);
    }
  }, [session]);

  const loadPastResearch = useCallback(async (runId) => {
    if (requestRef.current) {
      requestRef.current.abort();
    }
    
    resetState();
    setStatus('running');
    
    try {
      const response = await fetch(`${API_BASE}/api/research/${runId}`, {
        headers: { 'Authorization': `Bearer ${session?.access_token}` }
      });
      if (!response.ok) throw new Error('Failed to load past research');
      
      const data = await response.json();
      setTopic(data.topic);
      
      if (data.status === 'completed' || data.status === 'error') {
        if (data.results?.report) setReport(data.results.report);
        if (data.results?.feedback) setFeedback(data.results.feedback);
        
        setSteps(prev => {
          const newSteps = { ...prev };
          STEP_ORDER.forEach(step => {
            if (data.results && data.results[step]) {
              newSteps[step] = {
                ...newSteps[step],
                status: 'completed',
                content: data.results[step]
              };
            }
          });
          return newSteps;
        });
      }
      
      setStatus(data.status);
    } catch (err) {
      console.error(err);
      setError('Failed to load past research');
      setStatus('error');
    }
  }, [session]);
  const deleteHistoryItem = useCallback(async (runId) => {
    if (!session) return;
    try {
      const response = await fetch(`${API_BASE}/api/research/${runId}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${session.access_token}` }
      });
      if (response.ok) {
        await fetchHistory();
      }
    } catch (err) {
      console.error('Failed to delete history item:', err);
    }
  }, [session, fetchHistory]);

  return {
    status,
    currentStep,
    steps,
    report,
    feedback,
    error,
    topic,
    history,
    startResearch,
    cancelResearch,
    startNewResearch,
    fetchHistory,
    loadPastResearch,
    deleteHistoryItem,
  };
}
