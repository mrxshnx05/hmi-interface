# HMI interface

WiFi HMI dashboard for an ESP32 WebSocket telemetry server.

## Run

```bash
npm install
npm run dev
```

Open the displayed local URL, enter the ESP32 WebSocket address (for example, the address assigned by the router), and select **Apply endpoint**.

## ESP32 WebSocket contract

The ESP32 should expose a WebSocket server, commonly on port `81`, and send JSON telemetry packets. Values are deliberately not populated until a valid packet arrives.

```json
{
  "voltage": 230.4,
  "current": 4.82,
  "powerFactor": 0.96,
  "trip": false,
  "tripTimeMs": 38
}
```

The interface also accepts `inputVoltage`, `measuredCurrent`, `tripped`, and `tripTime` field names. Trip controls send JSON commands back over the same socket:

```json
{ "command": "trip" }
{ "command": "reset" }
```

The trip button stays disabled while the WebSocket is disconnected.
