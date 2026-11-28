using System;
using System.Collections;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace InventarioAgente
{
    /// <summary>
    /// Lo que la persona indica antes del escaneo: dónde está el equipo y quién lo usa.
    /// Se envía en "declarado" y se recuerda en %ProgramData%\ScanGP\declaracion.json para la próxima vez.
    /// </summary>
    class Declaracion
    {
        public string SedeId, SedeNombre, UbicacionId, UbicacionNombre, PersonaId, PersonaNombre, PersonaArea;

        /// <summary>true si el nombre se escribió a mano porque no aparecía en la lista.</summary>
        public bool NombreManual { get { return string.IsNullOrEmpty(PersonaId) && !string.IsNullOrEmpty(PersonaNombre); } }

        public Dictionary<string, object> ParaEnviar()
        {
            Dictionary<string, object> d = new Dictionary<string, object>();
            d["sedeId"] = Nulo(SedeId);
            d["ubicacionId"] = Nulo(UbicacionId);
            d["personaId"] = Nulo(PersonaId);
            d["personaNombre"] = NombreManual ? PersonaNombre : null;
            return d;
        }

        /// <summary>"Ana Pérez · Sede Lima › Contabilidad" para mostrar en la ventana.</summary>
        public string Resumen()
        {
            string lugar = SedeNombre ?? "";
            if (!string.IsNullOrEmpty(UbicacionNombre)) lugar += " › " + UbicacionNombre;
            return (PersonaNombre ?? "") + (lugar.Length > 0 ? "  ·  " + lugar : "");
        }

        static string Nulo(string s) { return string.IsNullOrEmpty(s) ? null : s; }

        static string Ruta { get { return Log.Carpeta == null ? null : Path.Combine(Log.Carpeta, "declaracion.json"); } }

        public void Guardar()
        {
            try
            {
                if (Ruta == null) return;
                File.WriteAllText(Ruta, new JavaScriptSerializer().Serialize(this), new UTF8Encoding(false));
            }
            catch (Exception ex) { Log.Escribir("No se pudo recordar la declaración: " + ex.Message); }
        }

        public static Declaracion Cargar()
        {
            try
            {
                if (Ruta == null || !File.Exists(Ruta)) return null;
                Declaracion d = new JavaScriptSerializer().Deserialize<Declaracion>(File.ReadAllText(Ruta, Encoding.UTF8));
                return d != null && !string.IsNullOrEmpty(d.SedeId) ? d : null;
            }
            catch (Exception ex)
            {
                Log.Escribir("No se pudo leer la declaración guardada: " + ex.Message);
                return null;
            }
        }
    }

    class Opcion
    {
        public string Id, Nombre, Detalle;
        public List<Opcion> Hijas = new List<Opcion>();
        public override string ToString() { return string.IsNullOrEmpty(Detalle) ? Nombre : Nombre + "  —  " + Detalle; }
    }

    /// <summary>Listas que ofrece el servidor (ScanGP 1.2 en adelante).</summary>
    static class Listas
    {
        /// <summary>Sedes con sus oficinas. null si el servidor no las ofrece o no responde.</summary>
        public static List<Opcion> Sedes(Config cfg)
        {
            string json;
            if (!Enviador.Obtener(cfg, "opciones", out json)) return null;
            try
            {
                Dictionary<string, object> raiz = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(json);
                List<Opcion> sedes = new List<Opcion>();
                foreach (Dictionary<string, object> s in Lista(raiz, "sedes"))
                {
                    Opcion o = new Opcion { Id = Texto(s, "id"), Nombre = Texto(s, "nombre") };
                    foreach (Dictionary<string, object> u in Lista(s, "ubicaciones"))
                        o.Hijas.Add(new Opcion { Id = Texto(u, "id"), Nombre = Texto(u, "nombre") });
                    sedes.Add(o);
                }
                return sedes;
            }
            catch (Exception ex)
            {
                Log.Escribir("Respuesta de opciones inválida: " + ex.Message);
                return null;
            }
        }

        public static List<Opcion> Personas(Config cfg, string texto)
        {
            List<Opcion> r = new List<Opcion>();
            string json;
            if (!Enviador.Obtener(cfg, "personas?q=" + Uri.EscapeDataString(texto), out json)) return null;
            try
            {
                foreach (object x in new JavaScriptSerializer().Deserialize<ArrayList>(json))
                {
                    Dictionary<string, object> p = x as Dictionary<string, object>;
                    if (p != null) r.Add(new Opcion { Id = Texto(p, "id"), Nombre = Texto(p, "nombre"), Detalle = Texto(p, "area") });
                }
            }
            catch (Exception ex) { Log.Escribir("Respuesta de personas inválida: " + ex.Message); }
            return r;
        }

        static IEnumerable Lista(Dictionary<string, object> d, string k)
        {
            object v;
            return d != null && d.TryGetValue(k, out v) && v is IEnumerable ? (IEnumerable)v : new object[0];
        }

        static string Texto(Dictionary<string, object> d, string k)
        {
            object v;
            return d.TryGetValue(k, out v) && v != null ? v.ToString() : null;
        }
    }
}
