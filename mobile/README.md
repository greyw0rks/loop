# Loop for Android and iOS

This Expo app reads positions and receipts from a Loop web service. It stores the wallet address and read-only snapshots on the device. Open wallet signing, shared workspace management, and billing in the web app from the native screen.

```sh
npm ci
npm run typecheck
npm run export
npm start
```

Set `EXPO_PUBLIC_LOOP_API_URL` for a prefilled HTTPS server or enter the server in Settings. Android emulators can reach a local backend via `http://10.0.2.2:3094` when the emulator and server share a host. Physical devices should use the deployed HTTPS endpoint.

To distribute, connect this project to the Expo account that owns the release, configure the Apple and Google signing credentials, and run EAS Build with the production profile. Run the wallet handoff, data refresh, and offline read paths on physical Android and iOS devices before store submission.
