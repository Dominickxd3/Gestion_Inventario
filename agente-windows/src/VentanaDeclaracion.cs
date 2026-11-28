using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

namespace InventarioAgente
{
    /// <summary>Círculo con las iniciales de la persona elegida.</summary>
    class Iniciales : Control
    {
        public Iniciales()
        {
            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.UserPaint | ControlStyles.SupportsTransparentBackColor, true);
            BackColor = Color.Transparent;
        }

        protected override void OnTextChanged(EventArgs e) { base.OnTextChanged(e); Invalidate(); }

        protected override void OnPaint(PaintEventArgs e)
        {
            Graphics g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.ClearTypeGridFit;
            using (Brush b = new SolidBrush(Colores.AzulClaro)) g.FillEllipse(b, 0, 0, Width - 1, Height - 1);
            TextRenderer.DrawText(g, Text, Font, ClientRectangle, Colores.Azul, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter);
        }
    }

    /// <summary>
    /// Primera ventana con doble clic: sede, ubicación dentro de la sede y persona.
    /// "Continuar" escanea y envía todo; "Omitir" escanea sin estos datos (como ScanGP 1.1).
    /// </summary>
    class VentanaDeclaracion : Form
    {
        public Declaracion Resultado;

        readonly Config cfg;
        readonly List<Opcion> sedes;
        readonly ComboBox cmbSede = new ComboBox();
        readonly ComboBox cmbUbicacion = new ComboBox();
        readonly Label lblUbicacion = new Label();
        readonly TextBox txtPersona = new TextBox();
        readonly ListBox lstPersonas = new ListBox();
        readonly Panel tarjeta = new Panel();
        readonly Iniciales iniciales = new Iniciales();
        readonly Label lblNombre = new Label();
        readonly Label lblArea = new Label();
        readonly LinkLabel lnkCambiar = new LinkLabel();
        readonly Label lblPersona = new Label();
        readonly LinkLabel lnkManual = new LinkLabel();
        readonly Button btnContinuar = new Button();
        readonly Button btnOmitir = new Button();
        readonly System.Windows.Forms.Timer espera = new System.Windows.Forms.Timer { Interval = 350 };

        Opcion personaElegida;
        bool manual;
        bool ignorarTexto;
        int busqueda;

        const int Margen = 24, Ancho = 432;
        const string ElegirUbicacion = "Elige dónde está el equipo…";
        const string OtraUbicacion = "Otra / no está en la lista";
        const string SinUbicaciones = "Esta sede aún no tiene ubicaciones registradas";

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, string lParam);

        public VentanaDeclaracion(Config cfg, List<Opcion> sedes, Declaracion anterior)
        {
            this.cfg = cfg;
            this.sedes = sedes;
            Construir();
            LlenarUbicaciones(null);
            Precargar(anterior);
            Actualizar();
        }

        // ------------------------------------------------------------------ Construcción

        void Construir()
        {
            SuspendLayout();
            Font fuente = new Font("Segoe UI", 9.75f);
            Font titulo = new Font("Segoe UI Semibold", 9.75f);
            Font pequena = new Font("Segoe UI", 8.75f);

            Panel cabecera = new Panel { Dock = DockStyle.Top, Height = 76, BackColor = Color.White };
            cabecera.Paint += delegate (object s, PaintEventArgs e)
            {
                using (Pen p = new Pen(Colores.Pista)) e.Graphics.DrawLine(p, 0, cabecera.Height - 1, cabecera.Width, cabecera.Height - 1);
            };
            int xTexto = Margen;
            Image logo = VentanaRegistro.CargarLogo();
            if (logo != null)
            {
                cabecera.Controls.Add(new PictureBox { Image = logo, SizeMode = PictureBoxSizeMode.Zoom, Location = new Point(Margen, 14), Size = new Size(48, 48) });
                xTexto = Margen + 60;
            }
            cabecera.Controls.Add(new Label { Text = "Datos del equipo", AutoSize = true, ForeColor = Colores.Texto, Font = new Font("Segoe UI Semibold", 15f), Location = new Point(xTexto - 3, 12), BackColor = Color.Transparent });
            cabecera.Controls.Add(new Label { Text = "Dónde está y quién lo usa. Toma unos segundos.", AutoSize = true, ForeColor = Colores.Gris, Font = fuente, Location = new Point(xTexto, 45), BackColor = Color.Transparent });

            int y = 96;

            // 1. Sede
            Controls.Add(Titulo("Sede", y, titulo));
            cmbSede.SetBounds(Margen, y + 22, Ancho, 28);
            cmbSede.DropDownStyle = ComboBoxStyle.DropDownList;
            cmbSede.Font = fuente;
            cmbSede.Items.Add("Elige la sede…");
            foreach (Opcion s in sedes) cmbSede.Items.Add(s);
            cmbSede.SelectedIndex = 0;
            cmbSede.SelectedIndexChanged += delegate { LlenarUbicaciones(null); Actualizar(); };

            // 2. Ubicación dentro de la sede
            y += 66;
            Controls.Add(Titulo("Ubicación", y, titulo));
            cmbUbicacion.SetBounds(Margen, y + 22, Ancho, 28);
            cmbUbicacion.DropDownStyle = ComboBoxStyle.DropDownList;
            cmbUbicacion.Font = fuente;
            cmbUbicacion.SelectedIndexChanged += delegate { Actualizar(); };
            lblUbicacion.SetBounds(Margen, y + 52, Ancho, 18);
            lblUbicacion.Font = pequena;
            lblUbicacion.ForeColor = Colores.Gris;
            lblUbicacion.Text = "Oficina, área o puesto donde está el equipo.";

            // 3. Persona
            y += 86;
            Controls.Add(Titulo("¿Quién usa este equipo?", y, titulo));
            txtPersona.SetBounds(Margen, y + 22, Ancho, 28);
            txtPersona.Font = fuente;
            txtPersona.TextChanged += TextoCambiado;
            txtPersona.KeyDown += delegate (object s, KeyEventArgs e)
            {
                if (e.KeyCode == Keys.Down && lstPersonas.Visible) { lstPersonas.Focus(); lstPersonas.SelectedIndex = 0; e.Handled = true; }
            };

            // Tarjeta de la persona elegida: ocupa el lugar de la caja de texto.
            tarjeta.SetBounds(Margen, y + 22, Ancho, 52);
            tarjeta.BackColor = Colores.VerdeFondo;
            tarjeta.Paint += delegate (object s, PaintEventArgs e)
            {
                using (Pen p = new Pen(Color.FromArgb(134, 239, 172))) e.Graphics.DrawRectangle(p, 0, 0, tarjeta.Width - 1, tarjeta.Height - 1);
            };
            iniciales.SetBounds(12, 10, 32, 32);
            iniciales.Font = new Font("Segoe UI Semibold", 9.75f);
            lblNombre.SetBounds(54, 8, 300, 20);
            lblNombre.Font = titulo;
            lblNombre.ForeColor = Colores.Texto;
            lblNombre.AutoEllipsis = true;
            lblNombre.BackColor = Color.Transparent;
            lblArea.SetBounds(54, 27, 300, 18);
            lblArea.Font = pequena;
            lblArea.ForeColor = Colores.Gris;
            lblArea.AutoEllipsis = true;
            lblArea.BackColor = Color.Transparent;
            lnkCambiar.Text = "Cambiar";
            lnkCambiar.AutoSize = true;
            lnkCambiar.Font = fuente;
            lnkCambiar.LinkColor = Colores.Azul;
            lnkCambiar.BackColor = Color.Transparent;
            lnkCambiar.LinkClicked += delegate { QuitarPersona(); };
            tarjeta.Controls.Add(iniciales);
            tarjeta.Controls.Add(lblNombre);
            tarjeta.Controls.Add(lblArea);
            tarjeta.Controls.Add(lnkCambiar);
            tarjeta.Visible = false;

            // Resultados: lista flotante debajo de la caja, solo cuando hay coincidencias.
            lstPersonas.SetBounds(Margen, y + 50, Ancho, 120);
            lstPersonas.Font = fuente;
            lstPersonas.IntegralHeight = false;
            lstPersonas.BorderStyle = BorderStyle.FixedSingle;
            lstPersonas.ItemHeight = 26;
            lstPersonas.DrawMode = DrawMode.OwnerDrawFixed;
            lstPersonas.DrawItem += DibujarPersona;
            lstPersonas.Visible = false;
            lstPersonas.Click += delegate { ElegirPersona(lstPersonas.SelectedItem as Opcion); };
            lstPersonas.KeyDown += delegate (object s, KeyEventArgs e)
            {
                if (e.KeyCode == Keys.Enter) { ElegirPersona(lstPersonas.SelectedItem as Opcion); e.Handled = true; e.SuppressKeyPress = true; }
                else if (e.KeyCode == Keys.Escape) { lstPersonas.Visible = false; txtPersona.Focus(); e.Handled = true; }
            };

            lblPersona.SetBounds(Margen, y + 56, Ancho - 150, 34);
            lblPersona.Font = pequena;
            lblPersona.ForeColor = Colores.Gris;

            lnkManual.AutoSize = true;
            lnkManual.Font = pequena;
            lnkManual.LinkColor = Colores.Azul;
            lnkManual.LinkClicked += delegate
            {
                manual = !manual;
                personaElegida = null;
                lstPersonas.Visible = false;
                Actualizar();
                txtPersona.Focus();
            };
            lnkManual.Location = new Point(Margen + Ancho - 150, y + 56);
            yManual = y + 56;

            int yBotones = y + 112;
            Panel pie = new Panel { Location = new Point(0, yBotones - 16), Size = new Size(Margen * 2 + Ancho, 64), BackColor = Color.FromArgb(248, 250, 252) };
            pie.Paint += delegate (object s, PaintEventArgs e)
            {
                using (Pen p = new Pen(Colores.Pista)) e.Graphics.DrawLine(p, 0, 0, pie.Width, 0);
            };
            VentanaRegistro.EstiloBoton(btnOmitir, "Omitir", false);
            btnOmitir.Width = 104;
            btnOmitir.Location = new Point(Margen + Ancho - 104 - 8 - 112, 16);
            btnOmitir.Click += delegate { Resultado = null; DialogResult = DialogResult.Ignore; Close(); };
            VentanaRegistro.EstiloBoton(btnContinuar, "Continuar", true);
            btnContinuar.Width = 112;
            btnContinuar.Location = new Point(Margen + Ancho - 112, 16);
            btnContinuar.Click += delegate { Confirmar(); };
            pie.Controls.Add(btnOmitir);
            pie.Controls.Add(btnContinuar);

            Controls.Add(cabecera);
            Controls.Add(cmbSede);
            Controls.Add(cmbUbicacion);
            Controls.Add(lblUbicacion);
            Controls.Add(lstPersonas);
            Controls.Add(tarjeta);
            Controls.Add(txtPersona);
            Controls.Add(lblPersona);
            Controls.Add(lnkManual);
            Controls.Add(pie);
            lstPersonas.BringToFront();

            AutoScaleDimensions = new SizeF(96F, 96F);
            AutoScaleMode = AutoScaleMode.Dpi;
            ClientSize = new Size(Margen * 2 + Ancho, yBotones + 48);
            BackColor = Color.White;
            Font = fuente;
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            MinimizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            Text = Program.Producto + " - Datos del equipo";
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
            AcceptButton = btnContinuar;

            espera.Tick += delegate { espera.Stop(); Buscar(); };
            ResumeLayout(false);
            PerformLayout();
        }

        int yManual;

        protected override void OnShown(EventArgs e)
        {
            base.OnShown(e);
            try { SendMessage(txtPersona.Handle, 0x1501, (IntPtr)1, "Escribe al menos 3 letras de tu nombre o apellido"); } catch { }
            if (!(cmbSede.SelectedItem is Opcion)) cmbSede.Focus();
            else if (!UbicacionValida()) cmbUbicacion.Focus();
            else if (personaElegida == null) txtPersona.Focus();
            else btnContinuar.Focus();
        }

        static Label Titulo(string texto, int y, Font f)
        {
            return new Label { Text = texto, Location = new Point(Margen, y), Size = new Size(Ancho, 20), Font = f, ForeColor = Colores.Texto };
        }

        void DibujarPersona(object sender, DrawItemEventArgs e)
        {
            if (e.Index < 0) return;
            Opcion p = (Opcion)lstPersonas.Items[e.Index];
            bool sel = (e.State & DrawItemState.Selected) != 0;
            using (Brush fondo = new SolidBrush(sel ? Colores.AzulClaro : Color.White)) e.Graphics.FillRectangle(fondo, e.Bounds);
            Rectangle r = new Rectangle(e.Bounds.X + 10, e.Bounds.Y, e.Bounds.Width - 20, e.Bounds.Height);
            TextRenderer.DrawText(e.Graphics, p.Nombre, lstPersonas.Font, r, Colores.Texto, TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis);
            if (!string.IsNullOrEmpty(p.Detalle))
                TextRenderer.DrawText(e.Graphics, p.Detalle, new Font("Segoe UI", 8.75f), r, Colores.Gris, TextFormatFlags.Right | TextFormatFlags.VerticalCenter);
        }

        // ------------------------------------------------------------------ Sede y ubicación

        void Precargar(Declaracion d)
        {
            if (d == null) { if (sedes.Count == 1) cmbSede.SelectedIndex = 1; return; }
            for (int i = 0; i < sedes.Count; i++)
                if (string.Equals(sedes[i].Id, d.SedeId, StringComparison.OrdinalIgnoreCase)) cmbSede.SelectedIndex = i + 1;
            LlenarUbicaciones(d.UbicacionId ?? (d.SedeId != null ? "" : null));
            if (!string.IsNullOrEmpty(d.PersonaNombre))
            {
                if (!string.IsNullOrEmpty(d.PersonaId)) ElegirPersona(new Opcion { Id = d.PersonaId, Nombre = d.PersonaNombre, Detalle = d.PersonaArea }, false);
                else
                {
                    manual = true;
                    ignorarTexto = true;
                    txtPersona.Text = d.PersonaNombre;
                    ignorarTexto = false;
                }
            }
        }

        /// <param name="elegir">id a seleccionar; "" = "Otra / no está en la lista"; null = obligar a elegir.</param>
        void LlenarUbicaciones(string elegir)
        {
            cmbUbicacion.Items.Clear();
            Opcion sede = cmbSede.SelectedItem as Opcion;
            if (sede == null)
            {
                cmbUbicacion.Items.Add("Primero elige la sede");
                cmbUbicacion.SelectedIndex = 0;
                cmbUbicacion.Enabled = false;
                return;
            }
            if (sede.Hijas.Count == 0)
            {
                cmbUbicacion.Items.Add(SinUbicaciones);
                cmbUbicacion.SelectedIndex = 0;
                cmbUbicacion.Enabled = false;
                return;
            }
            cmbUbicacion.Enabled = true;
            cmbUbicacion.Items.Add(ElegirUbicacion);
            foreach (Opcion u in sede.Hijas) cmbUbicacion.Items.Add(u);
            cmbUbicacion.Items.Add(OtraUbicacion);
            cmbUbicacion.SelectedIndex = 0;
            if (elegir == "") cmbUbicacion.SelectedIndex = cmbUbicacion.Items.Count - 1;
            else if (elegir != null)
                for (int i = 1; i < cmbUbicacion.Items.Count - 1; i++)
                    if (string.Equals(((Opcion)cmbUbicacion.Items[i]).Id, elegir, StringComparison.OrdinalIgnoreCase)) cmbUbicacion.SelectedIndex = i;
        }

        /// <summary>Hay que elegir una ubicación, salvo que la sede no tenga ninguna registrada.</summary>
        bool UbicacionValida()
        {
            Opcion sede = cmbSede.SelectedItem as Opcion;
            if (sede == null) return false;
            if (sede.Hijas.Count == 0) return true;
            return cmbUbicacion.SelectedIndex > 0;
        }

        // ------------------------------------------------------------------ Persona

        void TextoCambiado(object sender, EventArgs e)
        {
            if (ignorarTexto) return;
            espera.Stop();
            if (!manual) espera.Start();
            Actualizar();
        }

        void Buscar()
        {
            string texto = txtPersona.Text.Trim();
            int numero = ++busqueda;
            if (texto.Length < 3) { lstPersonas.Visible = false; Actualizar(); return; }
            lblPersona.Text = "Buscando…";
            lblPersona.ForeColor = Colores.Gris;
            Thread t = new Thread(delegate ()
            {
                List<Opcion> r = Listas.Personas(cfg, texto);
                try
                {
                    BeginInvoke((MethodInvoker)delegate
                    {
                        if (numero != busqueda || IsDisposed || personaElegida != null || manual) return;   // ya se escribió o eligió otra cosa
                        lstPersonas.Items.Clear();
                        if (r != null) foreach (Opcion p in r) lstPersonas.Items.Add(p);
                        lstPersonas.Height = Math.Min(5, Math.Max(1, lstPersonas.Items.Count)) * lstPersonas.ItemHeight + 2;
                        lstPersonas.Visible = lstPersonas.Items.Count > 0;
                        Actualizar(r == null ? "No se pudo buscar. Revisa la conexión o usa «No aparezco en la lista»." : null);
                    });
                }
                catch { }
            });
            t.IsBackground = true;
            t.Start();
        }

        void ElegirPersona(Opcion p, bool enfocar = true)
        {
            if (p == null) return;
            personaElegida = p;
            manual = false;
            lstPersonas.Visible = false;
            lblNombre.Text = p.Nombre;
            lblArea.Text = string.IsNullOrEmpty(p.Detalle) ? "Trabajador registrado" : p.Detalle;
            iniciales.Text = InicialesDe(p.Nombre);
            lnkCambiar.Location = new Point(tarjeta.Width - lnkCambiar.PreferredWidth - 12, 16);
            Actualizar();
            if (enfocar) btnContinuar.Focus();
        }

        void QuitarPersona()
        {
            personaElegida = null;
            ignorarTexto = true;
            txtPersona.Text = "";
            ignorarTexto = false;
            Actualizar();
            txtPersona.Focus();
        }

        static string InicialesDe(string nombre)
        {
            string[] partes = (nombre ?? "").Split(new[] { ' ' }, StringSplitOptions.RemoveEmptyEntries);
            if (partes.Length == 0) return "?";
            string r = partes[0].Substring(0, 1);
            if (partes.Length > 1) r += partes[partes.Length > 2 ? 2 : 1].Substring(0, 1);
            return r.ToUpperInvariant();
        }

        // ------------------------------------------------------------------ Estado

        void Actualizar(string aviso = null)
        {
            string texto = txtPersona.Text.Trim();
            bool elegido = personaElegida != null;
            tarjeta.Visible = elegido;
            txtPersona.Visible = !elegido;
            lnkManual.Visible = !elegido;
            lblPersona.Visible = !elegido;
            lnkManual.Text = manual ? "Buscar en la lista" : "No aparezco en la lista";
            lnkManual.Location = new Point(Margen + Ancho - lnkManual.PreferredWidth, elegido ? yManual : yManual);
            lblPersona.Top = elegido ? yManual : yManual;

            if (aviso != null) { lblPersona.Text = aviso; lblPersona.ForeColor = Colores.Rojo; }
            else
            {
                lblPersona.ForeColor = Colores.Gris;
                if (elegido) lblPersona.Text = "";
                else if (manual) lblPersona.Text = texto.Length >= 3 ? "TI registrará a «" + texto + "» como trabajador." : "Escribe tu nombre completo.";
                else if (texto.Length < 3) lblPersona.Text = "Escribe tu nombre y elígelo de la lista.";
                else if (lstPersonas.Visible) lblPersona.Text = "Haz clic en tu nombre.";
                else if (!espera.Enabled) lblPersona.Text = "Sin coincidencias. Prueba con tu apellido.";
            }

            bool listo = cmbSede.SelectedItem is Opcion && UbicacionValida() && (elegido || (manual && texto.Length >= 3));
            btnContinuar.Enabled = listo;
            btnContinuar.BackColor = listo ? Colores.Azul : Colores.Borde;
        }

        void Confirmar()
        {
            Opcion sede = cmbSede.SelectedItem as Opcion;
            if (sede == null || !UbicacionValida()) return;
            Opcion ubicacion = cmbUbicacion.SelectedItem as Opcion;   // "Otra / no está" o sin ubicaciones → null (queda en «General»)
            Resultado = new Declaracion
            {
                SedeId = sede.Id, SedeNombre = sede.Nombre,
                UbicacionId = ubicacion != null ? ubicacion.Id : null,
                UbicacionNombre = ubicacion != null ? ubicacion.Nombre : null,
                PersonaId = personaElegida != null ? personaElegida.Id : null,
                PersonaNombre = personaElegida != null ? personaElegida.Nombre : txtPersona.Text.Trim(),
                PersonaArea = personaElegida != null ? personaElegida.Detalle : null,
            };
            Resultado.Guardar();
            DialogResult = DialogResult.OK;
            Close();
        }
    }
}
