import { useState, useEffect, useRef } from "react";
import { supabase, plantiosAPI, canteirosAPI } from "@/api/supabaseClient";
import { Sprout, Plus, LayoutGrid, FileText, ClipboardList, Printer, Pencil, ChevronDown, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import LocationSelect from "../components/LocationSelect";
import PlantioVaoDialog from "../components/PlantioVaoDialog";
import NotaFiscalDialog from "../components/NotaFiscalDialog";
import PlantioEstufaDialog from "../components/PlantioEstufaDialog";
import { toast } from "sonner";
import moment from "moment";
import { printCroquiFromPlantios } from "../components/CroquiPrint";
import { lerRegistrosPlantioConfiaveis, planejarNovoPlantio, validarLotePlantio, semanaAnoPlantio } from "@/lib/regrasPlantio";

export default function Plantio() {
  const [plantios, setPlantios] = useState([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const operacaoEmCurso = useRef(false);
  const [vaoDialogOpen, setVaoDialogOpen] = useState(false);
  const [notaDialogOpen, setNotaDialogOpen] = useState(false);
  const [estufaDialogOpen, setEstufaDialogOpen] = useState(false);
  const [editCroquiPlantios, setEditCroquiPlantios] = useState(null);
  const [buscaVariedade, setBuscaVariedade] = useState("");
  const [semanaAberta, setSemanaAberta] = useState(null);
  const [form, setForm] = useState({
    estufa: null,
    lado: "",
    vao: null,
    canteiro: null,
    variedade: "",
    quantidade: "",
    data_plantio: moment().format("YYYY-MM-DD"),
  });

  async function loadPlantios() {
    try {
      const data = await plantiosAPI.listAll();
      if (!Array.isArray(data)) throw new Error("Resposta inválida ao carregar plantios.");
      setPlantios(data);
    } catch (e) {
      console.warn('loadPlantios error:', e);
      toast.error("Não foi possível carregar o histórico: " + e.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadPlantios();
  }, []);

  function updateForm(field, value) {
    setForm({ ...form, [field]: value });
  }

  async function handleSubmit() {
    if (operacaoEmCurso.current) return;
    operacaoEmCurso.current = true;
    setSaving(true);
    let gravacaoIniciada = false;
    try {
      const registro = { ...form, variedade: String(form.variedade || "").trim(),
        quantidade: Number(form.quantidade), semana: moment(form.data_plantio).isoWeek() };
      validarLotePlantio([registro]);
      const atuais = await lerRegistrosPlantioConfiaveis(supabase, "canteiros", { estufa: form.estufa, vao: form.vao });
      // Pré-validar todo o plano e a ocupação dos dois lados antes do primeiro insert.
      const plano = planejarNovoPlantio([registro], atuais);
      gravacaoIniciada = true;
      await plantiosAPI.create(plano.plantios[0].dados);
      for (const item of plano.canteiros) {
        if (item.id) await canteirosAPI.update(item.id, item.dados);
        else await canteirosAPI.create(item.dados);
      }
      toast.success("Plantio registrado");
      setDialogOpen(false);
      setForm({ estufa: null, lado: "", vao: null, canteiro: null, variedade: "", quantidade: "", data_plantio: moment().format("YYYY-MM-DD") });
      await loadPlantios();
    } catch (e) {
      toast.error("Erro ao registrar plantio: " + e.message + (gravacaoIniciada ? " Pode haver gravação parcial. Atualize e confira o histórico antes de tentar novamente." : ""));
    } finally {
      operacaoEmCurso.current = false;
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="w-8 h-8 border-4 border-primary/20 border-t-primary rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="p-6 lg:p-10 max-w-7xl mx-auto space-y-8">
      <div className="flex items-center justify-between">
        <div>
          <div className="flex items-center gap-3 mb-2">
            <Sprout className="w-8 h-8 text-primary" />
            <h1 className="text-3xl font-bold tracking-tight">Plantio</h1>
          </div>
          <p className="text-muted-foreground">Registre novos plantios nos canteiros</p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <Button variant="outline" onClick={() => setNotaDialogOpen(true)} className="gap-2">
            <FileText className="w-4 h-4" /> Nota Fiscal
          </Button>
          <Button variant="outline" onClick={() => setVaoDialogOpen(true)} className="gap-2">
            <LayoutGrid className="w-4 h-4" /> Plantio por Vão
          </Button>
          <Button variant="outline" onClick={() => setEstufaDialogOpen(true)} className="gap-2">
            <ClipboardList className="w-4 h-4" /> Plantio por Estufa
          </Button>
          <Button onClick={() => setDialogOpen(true)} className="gap-2">
            <Plus className="w-4 h-4" /> Unitário
          </Button>
        </div>
      </div>

      {/* Search */}
      <div className="relative">
        <input
          type="text"
          placeholder="Buscar por variedade..."
          value={buscaVariedade}
          onChange={(e) => setBuscaVariedade(e.target.value)}
          className="w-full h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        />
        {buscaVariedade && (
          <button onClick={() => setBuscaVariedade("")} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground text-xs">✕</button>
        )}
      </div>

      <div className="space-y-3">
        <h2 className="text-lg font-semibold">Histórico de Plantios por Semana</h2>
        {(() => {
          const filtered = plantios.filter((p) => !buscaVariedade || p.variedade?.toLowerCase().includes(buscaVariedade.toLowerCase()));
          if (filtered.length === 0) return (
            <p className="text-sm text-muted-foreground text-center py-8">{buscaVariedade ? `Nenhum resultado para "${buscaVariedade}"` : "Nenhum plantio registrado"}</p>
          );

          // Agrupar por semana/ano
          const porSemana = {};
          for (const p of filtered) {
            const ref = semanaAnoPlantio(p);
            const key = `${ref.semana}-${ref.ano}`;
            if (!porSemana[key]) porSemana[key] = { ...ref, plantios: [] };
            if (p.data_plantio > porSemana[key].data) porSemana[key].data = p.data_plantio;
            porSemana[key].plantios.push(p);
          }
          const semanas = Object.entries(porSemana).sort((a, b) => {
            if (b[1].ano !== a[1].ano) return b[1].ano - a[1].ano;
            return b[1].semana - a[1].semana;
          });

          return semanas.map(([key, grupo]) => {
            const isAberta = semanaAberta === key;
            const totalMudas = grupo.plantios.reduce((s, p) => s + (Number(p.quantidade) || 0), 0);
            const variedades = [...new Set(grupo.plantios.map(p => p.variedade).filter(Boolean))];
            const isAtual = grupo.semana === moment().isoWeek() && grupo.ano === moment().isoWeekYear();

            return (
              <Card key={key} className="overflow-hidden">
                <div
                  className="flex items-center justify-between p-4 cursor-pointer hover:bg-muted/30 transition-colors"
                  onClick={() => setSemanaAberta(isAberta ? null : key)}
                >
                  <div className="flex items-center gap-3">
                    {isAberta ? <ChevronDown className="w-4 h-4 text-muted-foreground" /> : <ChevronRight className="w-4 h-4 text-muted-foreground" />}
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold">Semana {grupo.semana} / {grupo.ano}</span>
                        {isAtual && <span className="text-[11px] bg-primary/10 text-primary border border-primary/20 rounded px-2 py-0.5 font-medium">Semana atual</span>}
                      </div>
                      <div className="text-xs text-muted-foreground mt-0.5">
                        {grupo.plantios.length} registros · {variedades.length} variedades · {totalMudas.toLocaleString("pt-BR")} mudas
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap justify-end gap-2">
                    {[...new Set(grupo.plantios.map((p) => p.estufa).filter(Boolean))].sort((a, b) => a - b).map((numeroEstufa) => (
                      <Button
                        key={`edit-${numeroEstufa}`}
                        variant="outline"
                        size="sm"
                        className="gap-1.5 text-xs border-primary/30 text-primary hover:bg-primary/5"
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditCroquiPlantios({ estufa: numeroEstufa, plantios: plantios.filter((p) => { const ref = semanaAnoPlantio(p); return Number(p.estufa) === Number(numeroEstufa) && ref.semana === grupo.semana && ref.ano === grupo.ano; }) });
                        }}
                      >
                        <Pencil className="w-3.5 h-3.5" /> Editar E{numeroEstufa}
                      </Button>
                    ))}
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-1.5 text-xs"
                      onClick={(e) => {
                        e.stopPropagation();
                        const completos = plantios.filter(p => {
                          const ref = semanaAnoPlantio(p);
                          return ref.semana === grupo.semana && ref.ano === grupo.ano;
                        });
                        printCroquiFromPlantios(completos, grupo.data, true);
                      }}
                    >
                      <Printer className="w-3.5 h-3.5" /> Croqui
                    </Button>
                  </div>
                </div>

                {isAberta && (
                  <CardContent className="pt-0 pb-4">
                    <div className="overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Data</TableHead>
                            <TableHead>Local</TableHead>
                            <TableHead>Variedade</TableHead>
                            <TableHead className="text-right">Mudas</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {grupo.plantios.map((p) => (
                            <TableRow key={p.id}>
                              <TableCell>{moment(p.data_plantio).format("DD/MM/YYYY")}</TableCell>
                              <TableCell>E{p.estufa} {p.lado} V{p.vao}-C{p.canteiro}</TableCell>
                              <TableCell>{p.variedade}</TableCell>
                              <TableCell className="text-right font-medium">{p.quantidade}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  </CardContent>
                )}
              </Card>
            );
          });
        })()}
      </div>

      <Dialog open={dialogOpen} onOpenChange={(o) => { if (!saving) setDialogOpen(o); }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Novo Plantio</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <LocationSelect
              estufa={form.estufa}
              lado={form.lado}
              vao={form.vao}
              canteiro={form.canteiro}
              onChange={updateForm}
            />
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Variedade *</Label>
                <Input
                  placeholder="Ex: Anastasia Fuego"
                  value={form.variedade}
                  onChange={(e) => updateForm("variedade", e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Quantidade *</Label>
                <Input
                  type="number"
                  placeholder="Mudas"
                  value={form.quantidade}
                  onChange={(e) => updateForm("quantidade", e.target.value)}
                  min={1}
                  max={2000}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Data do Plantio</Label>
              <Input
                type="date"
                value={form.data_plantio}
                onChange={(e) => updateForm("data_plantio", e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={saving} onClick={() => setDialogOpen(false)}>Cancelar</Button>
            <Button onClick={handleSubmit} disabled={saving}>{saving ? "Salvando..." : "Registrar"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <PlantioVaoDialog
        open={vaoDialogOpen}
        onClose={() => setVaoDialogOpen(false)}
        onSaved={loadPlantios}
      />
      <NotaFiscalDialog
        open={notaDialogOpen}
        onClose={() => setNotaDialogOpen(false)}
        onSaved={loadPlantios}
      />
      <PlantioEstufaDialog
        open={estufaDialogOpen || Boolean(editCroquiPlantios)}
        initialPlantios={editCroquiPlantios?.plantios || null}
        initialEstufa={editCroquiPlantios?.estufa || null}
        onClose={() => { setEstufaDialogOpen(false); setEditCroquiPlantios(null); }}
        onSaved={loadPlantios}
      />
    </div>
  );
}
