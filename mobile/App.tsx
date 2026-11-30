import {useCallback, useEffect, useRef, useState, type ReactNode} from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {ActivityIndicator, Linking, Pressable, RefreshControl, ScrollView, StatusBar, StyleSheet, Text, TextInput, View} from "react-native";
import {SafeAreaProvider, SafeAreaView} from "react-native-safe-area-context";

type Entry = {
  sequence: string; status: string; amount: number; before: number | null; after: number | null;
  txOrigin?: string; txReactive?: string; txCallback?: string; observedAt: number;
};
type PositionSnapshot = {
  position?: {health: number | null; debt: number; collateral: number; price: number};
  reserve: number;
  policy?: {active: boolean; revoked: boolean; trigger: number; target: number};
  timeline: Entry[];
  deployment: {mode: string; chainId: number} | null;
};

const defaults = process.env.EXPO_PUBLIC_LOOP_API_URL ?? "";
const key = "loop-mobile-settings-v1";
const addressPattern = /^0x[a-fA-F0-9]{40}$/;
const format = (value?: number | null) => value == null ? "—" : value.toLocaleString(undefined, {maximumFractionDigits: 2});
const truncate = (address: string) => address.slice(0, 8) + "…" + address.slice(-4);
const tabs = ["Overview", "Activity", "Settings"] as const;
type Tab = typeof tabs[number];

function checkedUrl(input: string) {
  const url = new URL(input.trim());
  if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "10.0.2.2"].includes(url.hostname))) {
    throw new Error("Enter an HTTPS Loop URL.");
  }
  if (url.username || url.password || url.search || url.hash) throw new Error("Enter the base URL of the Loop app.");
  return url.origin;
}

function Button({title, onPress, secondary = false}: {title: string; onPress: () => void; secondary?: boolean}) {
  return <Pressable accessibilityRole="button" style={({pressed}) => [styles.button, secondary && styles.secondaryButton, pressed && styles.pressed]} onPress={onPress}>
    <Text style={secondary ? styles.secondaryText : styles.buttonText}>{title}</Text>
  </Pressable>;
}

function Card({children}: {children: ReactNode}) {
  return <View style={styles.card}>{children}</View>;
}

function AppContent() {
  const [tab, setTab] = useState<Tab>("Overview");
  const [api, setApi] = useState(defaults);
  const [account, setAccount] = useState("");
  const [draftApi, setDraftApi] = useState(defaults);
  const [draftAccount, setDraftAccount] = useState("");
  const [data, setData] = useState<PositionSnapshot>();
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [stale, setStale] = useState(false);
  const [selectedReceipt, setSelectedReceipt] = useState<string>();
  const active = useRef<AbortController | null>(null);

  useEffect(() => {
    let mounted = true;
    AsyncStorage.getItem(key).then((stored) => {
      if (!mounted || !stored) return;
      const {api: savedApi, account: savedAccount} = JSON.parse(stored);
      setApi(savedApi); setDraftApi(savedApi);
      setAccount(savedAccount); setDraftAccount(savedAccount);
    }).catch(() => {});
    return () => {mounted = false;};
  }, []);

  const refresh = useCallback(async () => {
    if (!api || !account) return;
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    const timer = setTimeout(() => controller.abort(), 12000);
    const cache = key + ":" + api + ":" + account.toLowerCase();
    setLoading(true);
    setMessage("");
    try {
      const response = await fetch(api + "/api/protection?address=" + account, {signal: controller.signal});
      if (!response.ok) throw new Error("Loop returned " + response.status + ".");
      const snapshot = await response.json() as PositionSnapshot;
      if (active.current !== controller) return;
      setData(snapshot);
      setStale(false);
      void AsyncStorage.setItem(cache, JSON.stringify(snapshot)).catch(() => {});
    } catch {
      const saved = await AsyncStorage.getItem(cache).catch(() => null);
      if (active.current !== controller) return;
      if (saved) {
        setData(JSON.parse(saved)); setStale(true);
        setMessage("Showing the last saved view.");
      } else {setMessage("Unable to reach Loop. Check your connection and API URL.");}
    } finally {
      clearTimeout(timer);
      if (active.current === controller) setLoading(false);
    }
  }, [api, account]);

  useEffect(() => {
    setData(undefined);
    setStale(false);
    void refresh();
    return () => {active.current?.abort(); active.current = null;};
  }, [refresh]);

  const save = async () => {
    try {
      const url = checkedUrl(draftApi);
      const address = draftAccount.trim();
      if (!addressPattern.test(address)) throw new Error("Enter a valid EVM wallet address.");
      await AsyncStorage.setItem(key, JSON.stringify({api: url, account: address}));
      setApi(url); setAccount(address); setMessage(""); setTab("Overview");
      if (url === api && address === account) void refresh();
    } catch (error) {setMessage((error as Error).message);}
  };

  const openUrl = (url: string) => {void Linking.openURL(url).catch(() => setMessage("This link could not be opened."));};
  const local = data?.deployment?.mode === "local";
  const route = (hash: string) => openUrl(api + "/#" + hash);
  const report = data?.position;
  const status = !data?.policy ? "Unconfigured" : data.policy.revoked ? "Revoked" : !data.policy.active ?
    "Paused" : data.reserve > 0 ? "Active" : "Needs funding";
  const links = (entry: Entry) => [
    ["Origin event", entry.txOrigin, "https://sepolia.basescan.org/tx/"],
    ["Reactive request", entry.txReactive, "https://lasna.reactscan.net/tx/"],
    ["Base callback", entry.txCallback, "https://sepolia.basescan.org/tx/"],
  ] as const;

  return <SafeAreaView style={styles.safe}>
    <StatusBar barStyle="dark-content" backgroundColor="#f5f2fc"/>
    <View style={styles.navigation}>
      <Text style={styles.logo}>Loop</Text>
      <Text style={styles.caption}>{local ? "Local demo" : "Base Sepolia · Lasna"}</Text>
    </View>
    <ScrollView contentContainerStyle={styles.content} refreshControl={
      tab !== "Settings" ? <RefreshControl refreshing={loading} onRefresh={() => void refresh()} tintColor="#6955df"/> : undefined}>
      <Text accessibilityRole="header" style={styles.title}>{tab === "Overview" ? "Your protection" : tab}</Text>
      {!!message && <Text accessibilityRole="alert" style={[styles.notice, stale && styles.stale]}>{message}</Text>}
      {tab === "Settings" ? <Card>
        <Text style={styles.heading}>Connection</Text>
        <Text style={styles.label}>Loop API URL</Text>
        <TextInput accessibilityLabel="Loop API URL" style={styles.input} value={draftApi} onChangeText={setDraftApi} autoCapitalize="none" keyboardType="url" autoCorrect={false} placeholder="https://loop.example" placeholderTextColor="#716884"/>
        <Text style={styles.label}>Wallet address to watch</Text>
        <TextInput accessibilityLabel="Wallet address" style={styles.input} value={draftAccount} onChangeText={setDraftAccount} autoCapitalize="none" autoCorrect={false} placeholder="0x…" placeholderTextColor="#716884"/>
        <Button title="Save connection" onPress={() => void save()}/>
      </Card> : !account || !api ? <Card>
        <Text style={styles.heading}>Watch a position</Text>
        <Text style={styles.caption}>Add a Loop server and a wallet address to see protection and receipts.</Text>
        <Button title="Set up connection" onPress={() => setTab("Settings")}/>
      </Card> : tab === "Overview" ? <>
        <Card>
          <View style={styles.row}><Text style={styles.heading}>Health factor</Text><Text style={styles.pill}>{status}</Text></View>
          {loading && !report ? <ActivityIndicator color="#6955df" accessibilityLabel="Loading position"/> : <Text style={styles.measure}>{format(report?.health)}</Text>}
          <Text style={styles.caption}>{truncate(account)}</Text>
          <View style={styles.row}><Text style={styles.caption}>Debt</Text><Text style={styles.value}>{format(report?.debt)} dUSD</Text></View>
          <View style={styles.row}><Text style={styles.caption}>Reserve</Text><Text style={styles.value}>{format(data?.reserve)} dUSD</Text></View>
          {data?.policy && <View style={styles.row}><Text style={styles.caption}>Trigger / target</Text><Text style={styles.value}>{format(data.policy.trigger)} / {format(data.policy.target)}</Text></View>}
        </Card>
        <Card>
          <Text style={styles.heading}>Protection policy</Text>
          <Button title="Open wallet tools on web" onPress={() => route("protection")}/>
          <Button title="Open shared workspaces on web" secondary onPress={() => route("workspace")}/>
        </Card>
      </> : <Card>
        <Text style={styles.heading}>Rescue receipts</Text>
        {!(data?.timeline.length) && <Text style={styles.caption}>{loading ? "Loading receipts…" : "No receipts in the recent activity window."}</Text>}
        {data?.timeline.map((entry) => {
          const id = entry.txCallback ?? entry.txOrigin ?? entry.sequence;
          return <View key={id} style={styles.receipt}>
            <Pressable accessibilityRole="button" accessibilityState={{expanded: id === selectedReceipt}}
              onPress={() => setSelectedReceipt(id === selectedReceipt ? undefined : id)} style={styles.receiptHeader}>
              <Text style={styles.value}>{entry.status}</Text><Text style={styles.caption}>{format(entry.amount)} dUSD</Text>
            </Pressable>
            {id === selectedReceipt && <View style={styles.details}>
              <Text style={styles.caption}>Health {format(entry.before)} → {format(entry.after)}</Text>
              {links(entry).flatMap(([label, hash, base]) => !hash ? [] : local ?
                [<Text key={label} selectable style={styles.caption}>{label} {hash}</Text>] :
                [<Button key={label} title={label} secondary onPress={() => openUrl(base + hash)}/>])}
            </View>}
          </View>;
        })}
      </Card>}
    </ScrollView>
    <View accessibilityRole="tablist" style={styles.tabs}>{tabs.map((name) => <Pressable key={name} accessibilityRole="tab" accessibilityState={{selected: tab === name}}
      onPress={() => {setTab(name);setMessage("");}} style={[styles.tab, tab === name && styles.activeTab]}>
      <Text style={[styles.tabText, tab === name && styles.activeTabText]}>{name}</Text>
    </Pressable>)}</View>
  </SafeAreaView>;
}

export default function App() {
  return <SafeAreaProvider><AppContent/></SafeAreaProvider>;
}

const styles = StyleSheet.create({
  safe:{flex:1,backgroundColor:"#f5f2fc"},navigation:{paddingHorizontal:20,paddingBottom:5,paddingTop:12,flexDirection:"row",alignItems:"center",justifyContent:"space-between"},
  logo:{fontSize:25,fontWeight:"800",color:"#262049"},content:{padding:18,gap:14,paddingBottom:28},title:{fontSize:34,fontWeight:"700",letterSpacing:-1,color:"#211938"},
  heading:{fontSize:18,fontWeight:"700",color:"#241a43"},caption:{fontSize:13,color:"#5e5477",lineHeight:19},
  card:{backgroundColor:"#fff",borderRadius:22,padding:16,gap:12,borderWidth:1,borderColor:"#e8e1f5"},
  label:{fontSize:14,fontWeight:"600",color:"#473b62"},value:{fontSize:15,fontWeight:"600",color:"#251941"},measure:{fontSize:44,fontWeight:"800",color:"#5b4bc7"},
  row:{flexDirection:"row",justifyContent:"space-between",alignItems:"center",gap:10},pill:{color:"#573fae",backgroundColor:"#eee9ff",fontSize:13,paddingVertical:5,paddingHorizontal:10,borderRadius:14},
  button:{borderRadius:12,minHeight:48,paddingHorizontal:13,paddingVertical:12,alignItems:"center",justifyContent:"center",backgroundColor:"#5b48ca"},
  secondaryButton:{backgroundColor:"#eee9ff"},buttonText:{fontSize:14,fontWeight:"700",color:"#fff"},secondaryText:{fontSize:14,fontWeight:"600",color:"#4932a2"},pressed:{opacity:.7},
  input:{minHeight:48,borderWidth:1,borderColor:"#dcd3f0",borderRadius:12,fontSize:16,paddingHorizontal:10,color:"#241a43",backgroundColor:"#fbf9ff"},
  notice:{fontSize:13,padding:10,backgroundColor:"#fce8ea",borderRadius:10,color:"#7b2034"},stale:{backgroundColor:"#fff0d9",color:"#724316"},
  tabs:{flexDirection:"row",gap:5,padding:6,marginHorizontal:14,marginBottom:9,borderRadius:16,backgroundColor:"#6b55de"},
  tab:{flex:1,minHeight:48,alignItems:"center",justifyContent:"center",borderRadius:12},activeTab:{backgroundColor:"#fff"},
  tabText:{color:"#fff",fontWeight:"600"},activeTabText:{color:"#4a37ac"},
  receipt:{borderTopWidth:1,borderTopColor:"#e8e1f5"},receiptHeader:{minHeight:48,flexDirection:"row",alignItems:"center",justifyContent:"space-between"},details:{gap:8,paddingVertical:6},
});
