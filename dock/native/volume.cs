using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

internal static class DockVolume
{
    private static readonly Guid DeviceEnumerator = new Guid("BCDE0395-E52F-467C-8E3D-C4579291692E");

    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDeviceEnumerator
    {
        void EnumAudioEndpoints(int flow, uint state, out IntPtr devices);
        [PreserveSig] int GetDefaultAudioEndpoint(int flow, int role, out IMMDevice device);
    }

    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDevice
    {
        void Activate(ref Guid iid, int context, IntPtr parameters, [MarshalAs(UnmanagedType.IUnknown)] out object instance);
        void OpenPropertyStore(int access, out IntPtr properties);
        void GetId(out IntPtr id);
    }

    [ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioEndpointVolume
    {
        void RegisterControlChangeNotify(IntPtr callback);
        void UnregisterControlChangeNotify(IntPtr callback);
        void GetChannelCount(out uint count);
        void SetMasterVolumeLevel(float level, IntPtr context);
        void SetMasterVolumeLevelScalar(float level, IntPtr context);
        void GetMasterVolumeLevel(out float level);
        void GetMasterVolumeLevelScalar(out float level);
        void SetChannelVolumeLevel(uint channel, float level, IntPtr context);
        void SetChannelVolumeLevelScalar(uint channel, float level, IntPtr context);
        void GetChannelVolumeLevel(uint channel, out float level);
        void GetChannelVolumeLevelScalar(uint channel, out float level);
        void SetMute([MarshalAs(UnmanagedType.Bool)] bool muted, IntPtr context);
        void GetMute([MarshalAs(UnmanagedType.Bool)] out bool muted);
    }

    internal static object Execute(Dictionary<string, object> request)
    {
        string command = Convert.ToString(request["command"]);
        if (command != "get" && command != "set") throw new ArgumentException("未知的音量操作");
        object enumerator = null, endpointVolume = null;
        IMMDevice endpoint = null;
        IntPtr id = IntPtr.Zero;
        try
        {
            enumerator = Activator.CreateInstance(Type.GetTypeFromCLSID(DeviceEnumerator, true));
            int result = ((IMMDeviceEnumerator)enumerator).GetDefaultAudioEndpoint(0, 1, out endpoint); // Render, multimedia.
            if (result == unchecked((int)0x80070490)) return new { available = false };
            Marshal.ThrowExceptionForHR(result);
            endpoint.GetId(out id);
            string device = Marshal.PtrToStringUni(id);
            Guid volumeInterface = typeof(IAudioEndpointVolume).GUID;
            endpoint.Activate(ref volumeInterface, 23, IntPtr.Zero, out endpointVolume); // CLSCTX_ALL
            var volume = (IAudioEndpointVolume)endpointVolume;
            if (command == "set" && device == Convert.ToString(request["endpoint"]))
            {
                if (request.ContainsKey("level"))
                {
                    int value = Convert.ToInt32(request["level"]);
                    if (value < 0 || value > 100) throw new ArgumentOutOfRangeException("level");
                    volume.SetMasterVolumeLevelScalar(value / 100f, IntPtr.Zero);
                }
                if (request.ContainsKey("muted")) volume.SetMute(Convert.ToBoolean(request["muted"]), IntPtr.Zero);
            }
            float level;
            bool muted;
            volume.GetMasterVolumeLevelScalar(out level);
            volume.GetMute(out muted);
            return new { available = true, endpoint = device, level = (int)Math.Round(level * 100), muted = muted };
        }
        finally
        {
            if (id != IntPtr.Zero) Marshal.FreeCoTaskMem(id);
            if (endpointVolume != null) Marshal.ReleaseComObject(endpointVolume);
            if (endpoint != null) Marshal.ReleaseComObject(endpoint);
            if (enumerator != null) Marshal.ReleaseComObject(enumerator);
        }
    }
}
