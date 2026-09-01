import { useEffect, useRef, useState } from 'react'
import './App.css'

function formatValue(value, unit = '') {
  return value === null || value === undefined ? '--' : `${value}${unit}`
}

function getSavedEndpoint() {
  const saved = localStorage.getItem('esp32Endpoint') || ''
  return /localhost|127\.0\.0\.1/.test(saved) ? '' : saved
}

function normalizeEndpoint(value) {
  const trimmed = value.trim()
  if (!trimmed) return ''
  if (/^(ws|wss|http|https):\/\//.test(trimmed)) return trimmed
  return `ws://${trimmed}:81`
}

function App() {
  const socketRef = useRef(null)
  const pollRef = useRef(null)
  const serialRef = useRef(null)
  const serialReaderRef = useRef(null)
  const serialBufferRef = useRef('')
  const [endpoint, setEndpoint] = useState(getSavedEndpoint)
  const [connectionState, setConnectionState] = useState('offline')
  const [connectionMessage, setConnectionMessage] = useState('Enter the ESP32 WiFi address to connect.')
  const [demoMode, setDemoMode] = useState(false)
  const [serialState, setSerialState] = useState('offline')
  const [telemetry, setTelemetry] = useState({ voltage: null, current: null, powerFactor: null, trip: null, tripTimeMs: null })
  const [history, setHistory] = useState([])
  const [events, setEvents] = useState([])

  const receiveTelemetry = (data, source = 'ESP32 / WiFi') => {
    try {
      const packet = typeof data === 'string' ? JSON.parse(data) : data
      const next = { voltage: packet.voltage ?? packet.inputVoltage ?? null, current: packet.current ?? packet.measuredCurrent ?? null, powerFactor: packet.powerFactor ?? null, trip: packet.trip ?? packet.tripped ?? null, tripTimeMs: packet.tripTimeMs ?? packet.tripTime ?? null }
      setTelemetry(next)
      if (next.voltage !== null) setHistory((items) => [...items, { value: Number(next.voltage), time: new Date() }].slice(-60))
      setEvents((items) => [{ time: new Date(), message: 'Telemetry packet received', source }, ...items].slice(0, 8))
    } catch {
      setEvents((items) => [{ time: new Date(), message: 'Invalid telemetry packet', source }, ...items].slice(0, 8))
    }
  }

  const connect = () => {
    const target = normalizeEndpoint(endpoint)
    if (!target) {
      setConnectionState('offline')
      setConnectionMessage('Enter the ESP32 WiFi address to connect.')
      return
    }
    socketRef.current?.close()
    window.clearInterval(pollRef.current)
    setEndpoint(target)
    localStorage.setItem('esp32Endpoint', target)
    setConnectionState('connecting')
    setConnectionMessage(`Connecting to ${target}`)

    if (endpoint.startsWith('ws://') || endpoint.startsWith('wss://')) {
      const socket = new WebSocket(target)
      socketRef.current = socket
      const timeout = window.setTimeout(() => {
        if (socket.readyState === WebSocket.CONNECTING) {
          socket.close()
          setConnectionState('offline')
          setConnectionMessage(`No response from ${target}. Check the ESP32 IP and WebSocket port.`)
        }
      }, 6000)
      socket.onopen = () => {
        window.clearTimeout(timeout)
        setConnectionState('online')
        setConnectionMessage(`Connected directly to ${target}`)
      }
      socket.onmessage = ({ data }) => receiveTelemetry(data)
      socket.onerror = () => {
        window.clearTimeout(timeout)
        setConnectionState('offline')
        setConnectionMessage(`Cannot reach ${target}. Check that both devices use the same WiFi network.`)
      }
      socket.onclose = () => {
        window.clearTimeout(timeout)
        setConnectionState('offline')
      }
      return
    }

    const pollTelemetry = async () => {
      try {
        const response = await fetch(`${target.replace(/\/$/, '')}/telemetry`, { cache: 'no-store' })
        if (!response.ok) throw new Error('Telemetry request failed')
        receiveTelemetry(await response.json())
        setConnectionState('online')
        setConnectionMessage(`Connected directly to ${target}`)
      } catch {
        setConnectionState('offline')
        setConnectionMessage(`Cannot fetch ${target}/telemetry. Check the ESP32 HTTP server and WiFi network.`)
      }
    }
    pollTelemetry()
    pollRef.current = window.setInterval(pollTelemetry, 1800)
  }

  const connectSerial = async () => {
    if (!('serial' in navigator)) {
      setConnectionMessage('USB serial requires Chrome or Edge on the laptop.')
      return
    }
    try {
      const port = await navigator.serial.requestPort()
      await port.open({ baudRate: 115200 })
      serialRef.current = port
      setSerialState('online')
      setConnectionMessage('Arduino Uno connected over USB at 115200 baud.')
      const decoder = new TextDecoderStream()
      port.readable.pipeTo(decoder.writable)
      const reader = decoder.readable.getReader()
      serialReaderRef.current = reader
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        serialBufferRef.current += value
        const lines = serialBufferRef.current.split(/\r?\n/)
        serialBufferRef.current = lines.pop() || ''
        lines.filter(Boolean).forEach((line) => receiveTelemetry(line, 'Arduino Uno / USB'))
      }
    } catch (error) {
      setSerialState('offline')
      setConnectionMessage(error.name === 'NotFoundError' ? 'No Arduino USB port selected.' : 'Arduino USB connection failed. Check the cable and 115200 baud setting.')
    }
  }

  useEffect(() => {
    if (endpoint) connect()
    return () => {
      socketRef.current?.close()
      window.clearInterval(pollRef.current)
      serialReaderRef.current?.cancel()
      serialRef.current?.close()
    }
  }, [])

  useEffect(() => {
    if (!demoMode) return undefined
    setConnectionState('online')
    setConnectionMessage('Demo telemetry enabled. No ESP32 data is being used.')
    const demoTimer = window.setInterval(() => {
      const now = Date.now()
      const demoVoltage = Number((230 + Math.sin(now / 4200) * 1.8).toFixed(1))
      const demoCurrent = Number((4.8 + Math.sin(now / 3100) * 0.35).toFixed(2))
      setTelemetry({ voltage: demoVoltage, current: demoCurrent, powerFactor: Number((0.96 + Math.sin(now / 5000) * 0.02).toFixed(2)), trip: false, tripTimeMs: null })
      setHistory((items) => [...items, { value: demoVoltage, time: new Date() }].slice(-60))
      setEvents((items) => [{ time: new Date(), message: 'Demo telemetry packet', source: 'HMI demo mode' }, ...items].slice(0, 8))
    }, 1800)
    return () => window.clearInterval(demoTimer)
  }, [demoMode])

  const sendTripCommand = async (command) => {
    const message = JSON.stringify({ command })
    if (serialRef.current?.writable) {
      const writer = serialRef.current.writable.getWriter()
      await writer.write(`${message}\n`)
      writer.releaseLock()
    } else if (socketRef.current?.readyState === WebSocket.OPEN) {
      socketRef.current.send(message)
    } else if (endpoint.startsWith('http://') || endpoint.startsWith('https://')) {
      try {
        await fetch(`${endpoint.replace(/\/$/, '')}/command`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: message })
      } catch {
        setConnectionState('offline')
      }
    }
  }

  const isTripped = telemetry.trip === true
  const chartPoints = history.length > 1
    ? history.map((item, index) => `${(index / (history.length - 1)) * 760},${186 - Math.max(0, Math.min(1, (item.value - Math.min(...history.map((point) => point.value))) / Math.max(0.01, Math.max(...history.map((point) => point.value)) - Math.min(...history.map((point) => point.value))))) * 145}`).join(' ')
    : ''

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand-lockup"><div className="brand-mark">HMI</div><div><p className="eyebrow">HMI INTERFACE</p><h1>Electrical monitor <span>/ ESP32</span></h1></div></div>
        <div className="top-actions"><div className="connection"><i className={`${demoMode ? 'connecting' : serialState === 'online' ? 'online' : connectionState}-dot`} /><span>{demoMode ? 'DEMO MODE' : serialState === 'online' ? 'ARDUINO USB' : connectionState === 'online' ? 'ESP32 WIFI' : connectionState === 'connecting' ? 'CONNECTING' : 'OFFLINE'}</span></div><button className="outline-button" type="button" onClick={connect}>{connectionState === 'online' ? 'Reconnect WiFi' : 'Connect WiFi'}</button></div>
      </header>
      <section className="content">
        <div className="connection-bar"><label htmlFor="endpoint">ESP32 LOCAL WIFI</label><input id="endpoint" value={endpoint} disabled={demoMode} onChange={(event) => setEndpoint(event.target.value)} placeholder="192.168.4.1 or ws://192.168.4.1:81" /><button className="outline-button" type="button" disabled={demoMode} onClick={connect}>Connect WiFi</button><button className="serial-button" type="button" disabled={demoMode || serialState === 'online'} onClick={connectSerial}>{serialState === 'online' ? 'Arduino USB connected' : 'Connect Arduino USB'}</button><button className={demoMode ? 'demo-button active' : 'demo-button'} type="button" onClick={() => { setDemoMode((value) => !value); setTelemetry({ voltage: null, current: null, powerFactor: null, trip: null, tripTimeMs: null }); setHistory([]); setEvents([]); }}> {demoMode ? 'Exit demo mode' : 'Show sample values'} </button><p className="connection-message">{connectionMessage}</p></div>
        <div className="page-heading"><div><p className="eyebrow">LIVE CONTROL ROOM</p><h2>System overview</h2></div><p className="last-sync">{connectionState === 'online' ? 'Receiving live telemetry' : 'Waiting for ESP32 telemetry'}</p></div>
        <div className="metrics-grid">
          <article className="metric-card"><div className="card-label"><span>INPUT VOLTAGE</span><b className="live-pill">{connectionState === 'online' ? 'LIVE' : 'NO DATA'}</b></div><div className="metric-value">{formatValue(telemetry.voltage, ' V')}</div><div className="metric-foot"><span className="stable">ESP32 input</span><span>Awaiting packet</span></div></article>
          <article className="metric-card"><div className="card-label"><span>MEASURED CURRENT</span><span className="transformer-icon">CT</span></div><div className="metric-value">{formatValue(telemetry.current, ' A')}</div><div className="metric-foot"><span className="stable">Transformer channel</span><span>Awaiting packet</span></div></article>
          <article className="metric-card"><div className="card-label"><span>POWER FACTOR</span><span className="quality-dot" /></div><div className="metric-value">{formatValue(telemetry.powerFactor)}</div><div className="metric-foot"><span className="stable">Calculated by ESP32</span><span>Awaiting packet</span></div></article>
        </div>
        <div className="main-grid">
          <article className="panel chart-panel"><div className="panel-heading"><div><p className="eyebrow">INPUT CHANNEL</p><h3>Voltage history</h3></div><div className="range-switch"><button className="selected" type="button">1 H</button><button type="button">8 H</button><button type="button">24 H</button></div></div><div className="chart-wrap"><svg viewBox="0 0 760 230" role="img" aria-label="Voltage history graph"><path className="grid-lines" d="M0 24H760 M0 78H760 M0 132H760 M0 186H760" />{chartPoints ? <polyline className="chart-line" points={chartPoints} /> : <text className="empty-chart" x="380" y="112" textAnchor="middle">No voltage data received</text>}</svg><div className="chart-scale"><span>High</span><span>Low</span></div><div className="chart-time"><span>Oldest packet</span><span>Now</span></div></div></article>
          <article className="panel trip-panel"><div className="panel-heading"><div><p className="eyebrow">PROTECTION CIRCUIT</p><h3>Trip control</h3></div><span className={isTripped ? 'state-badge tripped' : 'state-badge'}>{telemetry.trip === null ? 'NO DATA' : isTripped ? 'TRIPPED' : 'ARMED'}</span></div><div className="trip-status"><div className={isTripped ? 'trip-orbit active' : 'trip-orbit'}><span>{telemetry.trip === null ? '--' : isTripped ? '!' : 'OK'}</span></div><div><strong>{telemetry.trip === null ? 'Waiting for circuit state' : isTripped ? 'Circuit interrupted' : 'System is protected'}</strong><p>{telemetry.trip === null ? 'Connect the ESP32 to read protection state.' : isTripped ? 'Reset command is available.' : 'No active trip reported.'}</p></div></div><div className="trip-detail"><span>Trip state source</span><strong>ESP32 telemetry</strong><span>Response time</span><strong>{formatValue(telemetry.tripTimeMs, ' ms')}</strong></div><button className={isTripped ? 'trip-button reset' : 'trip-button'} type="button" disabled={connectionState !== 'online'} onClick={() => sendTripCommand(isTripped ? 'reset' : 'trip')}>{isTripped ? 'Reset protection' : 'Trip output'}</button></article>
        </div>
        <section className="event-section"><div className="section-title"><div><p className="eyebrow">EVENT LOG</p><h3>Recent activity</h3></div></div><div className="event-table"><div className="event-row header-row"><span>TIME</span><span>EVENT</span><span>SOURCE</span><span>STATUS</span></div>{events.length ? events.map((event, index) => <div className="event-row" key={`${event.time.toISOString()}-${index}`}><span>{event.time.toLocaleTimeString()}</span><span><i className="event-icon info">i</i>{event.message}</span><span>{event.source}</span><b className="ok-text">Received</b></div>) : <div className="empty-events">No events received from ESP32.</div>}</div></section>
      </section>
      <footer><span>HMI INTERFACE</span><span>{demoMode ? 'Sample values enabled' : serialState === 'online' ? 'Arduino connected over USB' : connectionState === 'online' ? 'ESP32 connected over local WiFi' : 'Hardware disconnected'} <i className="footer-dot" /> {demoMode ? 'No hardware data' : 'Hardware data only'}</span></footer>
    </main>
  )
}

export default App
