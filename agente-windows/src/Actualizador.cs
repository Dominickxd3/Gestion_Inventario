using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;

namespace InventarioAgente
{
    /// <summary>
    /// Actualización automática (1.3+). Antes de escanear, ScanGP pregunta a SU servidor qué programa entrega
    /// (huella SHA-256 sin el bloque de configuración). Si es distinto del propio, descarga el nuevo con la misma
    /// clave, comprueba la huella, se reemplaza y vuelve a ejecutarse con los mismos argumentos.
    /// Si algo falla, sigue con la versión actual: actualizar nunca impide registrar el equipo.
    /// </summary>
    static class Actualizador
    {
        const string Marca = "\r\n##SCANGP-CONFIG##";

        /// <summary>true si lanzó la versión nueva (el proceso actual debe terminar).</summary>
        public static bool Intentar(Config cfg, string[] args)
        {
            LimpiarAnterior();
            if (cfg.SoloLocal || Contiene(args, "actualizado") || Contiene(args, "sin-actualizar")) return false;
            try
            {
                string exe = System.Reflection.Assembly.GetExecutingAssembly().Location;
                string json;
                if (!Enviador.Obtener(cfg, "../scangp/version", out json)) return false;
                Dictionary<string, object> v = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(json);
                object remoto;
                if (v == null || !v.TryGetValue("sha256", out remoto) || remoto == null) return false;
                string esperado = remoto.ToString().ToLowerInvariant();

                string propio = HuellaBase(File.ReadAllBytes(exe));
                if (propio == esperado) return false;

                object version;
                v.TryGetValue("version", out version);
                Log.Escribir("Hay una versión nueva de ScanGP" + (version != null ? " (" + version + ")" : "") + ". Descargando…");
                byte[] nuevo;
                if (!Enviador.ObtenerBytes(cfg, "../scangp/actualizacion", out nuevo)) return false;
                if (HuellaBase(nuevo) != esperado)
                {
                    Log.Escribir("La descarga no coincide con la huella del servidor: se descarta.");
                    return false;
                }

                string destino = Reemplazar(exe, nuevo);
                if (destino == null) return false;
                ProcessStartInfo psi = new ProcessStartInfo(destino, Argumentos(args) + " --actualizado")
                {
                    UseShellExecute = false,
                    WorkingDirectory = Path.GetDirectoryName(destino),
                };
                Process.Start(psi);
                Log.Escribir("ScanGP actualizado: " + destino);
                return true;
            }
            catch (Exception ex)
            {
                Log.Escribir("No se pudo actualizar ScanGP (se sigue con esta versión): " + ex.Message);
                return false;
            }
        }

        /// <summary>
        /// Windows permite renombrar un .exe en uso: el actual pasa a ScanGP.anterior.exe y el nuevo ocupa su lugar.
        /// Si la carpeta no admite escritura (p. ej. una carpeta compartida), usa %ProgramData%\ScanGP\ScanGP.exe.
        /// </summary>
        static string Reemplazar(string exe, byte[] nuevo)
        {
            try
            {
                string temporal = exe + ".nuevo";
                string anterior = Path.Combine(Path.GetDirectoryName(exe), Path.GetFileNameWithoutExtension(exe) + ".anterior.exe");
                File.WriteAllBytes(temporal, nuevo);
                if (File.Exists(anterior)) File.Delete(anterior);
                File.Move(exe, anterior);
                File.Move(temporal, exe);
                return exe;
            }
            catch (Exception ex)
            {
                Log.Escribir("No se pudo reemplazar " + exe + " (" + ex.Message + "). Se usa la carpeta de ScanGP.");
                if (Log.Carpeta == null) return null;
                try
                {
                    string alterno = Path.Combine(Log.Carpeta, "ScanGP.exe");
                    File.WriteAllBytes(alterno, nuevo);
                    return alterno;
                }
                catch (Exception ex2)
                {
                    Log.Escribir("Tampoco se pudo guardar en " + Log.Carpeta + ": " + ex2.Message);
                    return null;
                }
            }
        }

        /// <summary>Borra la versión anterior que dejó la última actualización (ya no está en uso).</summary>
        static void LimpiarAnterior()
        {
            try
            {
                string exe = System.Reflection.Assembly.GetExecutingAssembly().Location;
                string anterior = Path.Combine(Path.GetDirectoryName(exe), Path.GetFileNameWithoutExtension(exe) + ".anterior.exe");
                if (File.Exists(anterior)) File.Delete(anterior);
                if (File.Exists(exe + ".nuevo")) File.Delete(exe + ".nuevo");
            }
            catch { }
        }

        /// <summary>SHA-256 del programa sin el bloque de configuración que agrega la web al descargarlo.</summary>
        public static string HuellaBase(byte[] archivo)
        {
            int largo = archivo.Length;
            byte[] marca = Encoding.ASCII.GetBytes(Marca);
            int desde = Math.Max(0, archivo.Length - 8192);
            for (int i = archivo.Length - marca.Length; i >= desde; i--)
            {
                bool igual = true;
                for (int j = 0; j < marca.Length && igual; j++) igual = archivo[i + j] == marca[j];
                if (igual) { largo = i; break; }
            }
            using (SHA256 sha = SHA256.Create())
            {
                byte[] h = sha.ComputeHash(archivo, 0, largo);
                StringBuilder sb = new StringBuilder(64);
                foreach (byte b in h) sb.Append(b.ToString("x2"));
                return sb.ToString();
            }
        }

        static bool Contiene(string[] args, string opcion)
        {
            foreach (string a in args) if (a.TrimStart('-', '/').Equals(opcion, StringComparison.OrdinalIgnoreCase)) return true;
            return false;
        }

        static string Argumentos(string[] args)
        {
            StringBuilder sb = new StringBuilder();
            foreach (string a in args)
            {
                if (sb.Length > 0) sb.Append(' ');
                sb.Append(a.IndexOf(' ') >= 0 ? "\"" + a.Replace("\"", "\\\"") + "\"" : a);
            }
            return sb.ToString();
        }
    }
}
