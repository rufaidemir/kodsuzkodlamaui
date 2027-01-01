# kodsuz: bu dosyayı tuval üretir; elle düzenleme (her kayıtta yeniden yazılır)
from dimag.dbpe import DBPE

pref_pairs = "C:\\Projeler\\PythonProjects\\Dimag\\data\\testdata.txt"


dbpe = DBPE(data_path=pref_pairs)
dbpe_token_stats = dbpe.token_stats()
dbpe_token_stat_graph = dbpe.token_stat_graph()
