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
  const [endpoint, setEndpoint] = useState(getSavedEndpoint)
  const [connectionState, setConnectionState] = useState('offline')
  const [connectionMessage, setConnectionMessage] = useState('Enter the ESP32 WiFi address to connect.')
  const [telemetry, setTelemetry] = useState({ voltage: null, current: null, powerFactor: null, trip: null, tripTimeMs: null })
  const [history, setHistory] = useState([])
  const [events, setEvents] = useState([])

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

    const receiveTelemetry = (data) => {
      try {
        const packet = typeof data === 'string' ? JSON.parse(data) : data
        const next = {
          voltage: packet.voltage ?? packet.inputVoltage ?? null,
          current: packet.current ?? packet.measuredCurrent ?? null,
          powerFactor: packet.powerFactor ?? null,
          trip: packet.trip ?? packet.tripped ?? null,
          tripTimeMs: packet.tripTimeMs ?? packet.tripTime ?? null,
        }
        setTelemetry(next)
        if (next.voltage !== null) setHistory((items) => [...items, { value: Number(next.voltage), time: new Date() }].slice(-60))
        setEvents((items) => [{ time: new Date(), message: 'Telemetry packet received', source: 'ESP32 / WiFi' }, ...items].slice(0, 8))
      } catch {
        setEvents((items) => [{ time: new Date(), message: 'Invalid telemetry packet', source: 'ESP32 / WiFi' }, ...items].slice(0, 8))
      }
    }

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

  useEffect(() => {
    if (endpoint) connect()
    return () => {
      socketRef.current?.close()
      window.clearInterval(pollRef.current)
    }
  }, [])

  const sendTripCommand = async (command) => {
    const message = JSON.stringify({ command })
    if (socketRef.current?.readyState === WebSocket.OPEN) {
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
        <div className="top-actions"><div className="connection"><i className={`${connectionState}-dot`} /><span>{connectionState === 'online' ? 'ESP32 ONLINE' : connectionState === 'connecting' ? 'CONNECTING' : 'ESP32 OFFLINE'}</span></div><button className="outline-button" type="button" onClick={connect}>{connectionState === 'online' ? 'Reconnect' : 'Connect'}</button></div>
      </header>
      <section className="content">
        <div className="connection-bar"><label htmlFor="endpoint">ESP32 LOCAL WIFI ENDPOINT</label><input id="endpoint" value={endpoint} onChange={(event) => setEndpoint(event.target.value)} placeholder="192.168.4.1 or ws://192.168.4.1:81" /><button className="outline-button" type="button" onClick={connect}>Connect</button><p className="connection-message">{connectionMessage}</p></div>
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
      <footer><span>HMI INTERFACE</span><span>{connectionState === 'online' ? 'WebSocket connected' : 'WebSocket disconnected'} <i className="footer-dot" /> Hardware data only</span></footer>
    </main>
  )
}

export default App
