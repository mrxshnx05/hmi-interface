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

For HTTP firmware, enter `http://<ESP32-IP>` instead. The ESP32 must return the same JSON object from `GET /telemetry` and accept the command object at `POST /command`. The browser polls `/telemetry` locally every 1.8 seconds.

## Arduino Uno USB cable

Use Chrome or Edge on the laptop, connect the Uno with a USB data cable, and select **Connect Arduino USB**. The Uno must print one JSON object per line over `Serial` at `115200` baud:

```cpp
Serial.println(F("{\"voltage\":230.4,\"current\":4.82,\"powerFactor\":0.96,\"trip\":false,\"tripTimeMs\":38}"));
```

The HMI sends trip commands as one JSON object per line on the same serial connection:

```text
{"command":"trip"}
{"command":"reset"}
```

The trip button stays disabled while the WebSocket is disconnected.
